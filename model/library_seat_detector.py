#!/usr/bin/env python3
"""
Library Dual-View Seat Occupancy Detector (Top-View & Side-View)
Marks BOTH Empty/Vacant chairs AND Full/Occupied chairs.

Uses:
  1. Custom fine-tuned library model (model/library_best.pt) trained on ground_floor_dataset
     for accurate empty_chair detection in both top-view and side-view library photos.
  2. Tiled + full-frame COCO YOLOv8n (yolov8n.pt) for person, chair, and belonging detection
     to identify occupied/full seats and filter false-positive empty detections.

Preserves model/best.pt untouched for CSED.
"""

import argparse
import json
import os
from pathlib import Path

os.environ["YOLO_VERBOSE"] = "False"
if "YOLO_CONFIG_DIR" not in os.environ:
    os.environ["YOLO_CONFIG_DIR"] = os.path.join(os.path.expanduser("~"), ".ultralytics_cfg")


def box_area(b):
    return max(1.0, float(b[2] - b[0]) * float(b[3] - b[1]))


def compute_overlap_metrics(box_a, box_b):
    """Returns (iou, containment_min, a_in_b, b_in_a, center_b_in_a)."""
    ix1 = max(box_a[0], box_b[0])
    iy1 = max(box_a[1], box_b[1])
    ix2 = min(box_a[2], box_b[2])
    iy2 = min(box_a[3], box_b[3])

    iw = max(0.0, ix2 - ix1)
    ih = max(0.0, iy2 - iy1)
    inter = iw * ih
    if inter <= 0:
        return 0.0, 0.0, 0.0, 0.0, False

    aa = box_area(box_a)
    ab = box_area(box_b)
    union = aa + ab - inter
    iou = inter / union if union > 0 else 0.0
    containment_min = inter / min(aa, ab)
    a_in_b = inter / aa
    b_in_a = inter / ab

    bcx = (box_b[0] + box_b[2]) / 2.0
    bcy = (box_b[1] + box_b[3]) / 2.0
    center_b_in_a = (box_a[0] <= bcx <= box_a[2]) and (box_a[1] <= bcy <= box_a[3])
    return iou, containment_min, a_in_b, b_in_a, center_b_in_a


def calculate_chair_person_score(chair_box, person_box):
    """Perspective-aware spatial overlap between a chair and a person."""
    iou, _, chair_cov, person_cov, _ = compute_overlap_metrics(chair_box, person_box)

    chair_cx = (chair_box[0] + chair_box[2]) / 2.0
    person_cx = (person_box[0] + person_box[2]) / 2.0
    chair_w = max(1.0, chair_box[2] - chair_box[0])
    horiz_offset = abs(chair_cx - person_cx) / chair_w

    if horiz_offset < 0.50 and (chair_cov > 0.35 or iou > 0.22):
        return max(iou, chair_cov, 0.50)
    return iou


def deduplicate_boxes(items, iou_thresh=0.40, containment_thresh=0.60):
    """NMS + containment deduplication sorted by confidence descending."""
    if not items:
        return []
    ordered = sorted(items, key=lambda x: x.get("confidence", 0), reverse=True)
    kept = []
    for item in ordered:
        ba = item["box"]
        dup = False
        for k in kept:
            iou, cont, _, _, _ = compute_overlap_metrics(ba, k["box"])
            if iou > iou_thresh or cont > containment_thresh:
                dup = True
                break
        if not dup:
            kept.append(item)
    return kept


def detect_view_mode(image_path, requested_view="auto"):
    """Detects whether an image is likely top-view (elevated/stitched) or side-view."""
    if requested_view in ("top", "side"):
        return requested_view
    try:
        import cv2
        import numpy as np

        img = cv2.imread(str(image_path))
        if img is None:
            return "side"
        # Stitched top-view panoramas typically have >15% pure black mask borders
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        black_ratio = float(np.mean(gray < 12))
        if black_ratio > 0.12:
            return "top"
    except Exception:
        pass
    return "side"


def run_tiled_coco(coco_model, img, orig_w, orig_h, conf_thresh=0.14, view_mode="side"):
    """
    Runs COCO YOLOv8n across full image + 2x2 overlapping tiles so distant/small
    seated students and chairs are captured in both side-view and top-view photos.
    """
    import cv2
    target_classes = [0, 24, 26, 56, 57, 63]  # person, backpack, handbag, chair, couch, laptop
    persons = []
    chairs = []
    belongings = []

    crops = [(0, 0, orig_w, orig_h)]
    # Add 2x2 overlapping tiles for high-density library scenes
    crops.extend([
        (0, 0, int(orig_w * 0.62), int(orig_h * 0.62)),
        (int(orig_w * 0.38), 0, orig_w, int(orig_h * 0.62)),
        (0, int(orig_h * 0.38), int(orig_w * 0.62), orig_h),
        (int(orig_w * 0.38), int(orig_h * 0.38), orig_w, orig_h),
    ])

    img_area = float(orig_w * orig_h)

    for idx, (c0, r0, c1, r1) in enumerate(crops):
        sub = img[r0:r1, c0:c1] if idx > 0 else img
        if sub is None or sub.size == 0:
            continue
        res = coco_model.predict(
            source=sub,
            imgsz=640,
            conf=conf_thresh if idx > 0 else max(0.16, conf_thresh),
            iou=0.45,
            agnostic_nms=True,
            classes=target_classes,
            verbose=False,
        )
        if not res:
            continue
        for b in res[0].boxes:
            cls_id = int(b.cls[0].item())
            conf = float(b.conf[0].item())
            x1, y1, x2, y2 = b.xyxy[0].tolist()
            gx1 = max(0, int(round(x1 + c0)))
            gy1 = max(0, int(round(y1 + r0)))
            gx2 = min(orig_w, int(round(x2 + c0)))
            gy2 = min(orig_h, int(round(y2 + r0)))
            box = [gx1, gy1, gx2, gy2]
            area = box_area(box)
            if area < 144 or area > img_area * 0.35:
                continue

            entry = {"box": box, "confidence": round(conf * 100.0, 1)}
            if cls_id == 0:
                persons.append(entry)
            elif cls_id in (56, 57):
                chairs.append(entry)
            else:
                label = "laptop" if cls_id == 63 else ("backpack" if cls_id == 24 else "belonging")
                entry["type"] = label
                belongings.append(entry)

    if view_mode == "top" and len(persons) < 4:
        # Stitched panoramic top-views can rotate desk rows 90/180/270 degrees; scan rotated 2x2 tiles
        rot_specs = [
            (cv2.ROTATE_90_CLOCKWISE, lambda x1, y1, x2, y2, w, h: [y1, h - x2, y2, h - x1]),
            (cv2.ROTATE_180, lambda x1, y1, x2, y2, w, h: [w - x2, h - y2, w - x1, h - y1]),
            (cv2.ROTATE_90_COUNTERCLOCKWISE, lambda x1, y1, x2, y2, w, h: [w - y2, x1, w - y1, x2]),
        ]
        for rot_code, map_fn in rot_specs:
            rimg = cv2.rotate(img, rot_code)
            rh, rw = rimg.shape[:2]
            for r0, r1 in [(0, int(rh * 0.62)), (int(rh * 0.38), rh)]:
                for c0, c1 in [(0, int(rw * 0.62)), (int(rw * 0.38), rw)]:
                    sub = rimg[r0:r1, c0:c1]
                    if sub is None or sub.size == 0:
                        continue
                    res = coco_model.predict(
                        source=sub,
                        imgsz=640,
                        conf=0.14,
                        iou=0.45,
                        agnostic_nms=True,
                        classes=[0],
                        verbose=False,
                    )
                    if not res:
                        continue
                    for b in res[0].boxes:
                        conf = float(b.conf[0].item())
                        x1, y1, x2, y2 = b.xyxy[0].tolist()
                        rx1, ry1, rx2, ry2 = x1 + c0, y1 + r0, x2 + c0, y2 + r0
                        ox1, oy1, ox2, oy2 = map_fn(rx1, ry1, rx2, ry2, orig_w, orig_h)
                        box = [
                            max(0, int(round(min(ox1, ox2)))),
                            max(0, int(round(min(oy1, oy2)))),
                            min(orig_w, int(round(max(ox1, ox2)))),
                            min(orig_h, int(round(max(oy1, oy2)))),
                        ]
                        area = box_area(box)
                        if 144 <= area <= img_area * 0.35:
                            persons.append({"box": box, "confidence": round(conf * 100.0, 1)})

    persons = deduplicate_boxes(persons, iou_thresh=0.42, containment_thresh=0.60)
    chairs = deduplicate_boxes(chairs, iou_thresh=0.38, containment_thresh=0.58)
    belongings = deduplicate_boxes(belongings, iou_thresh=0.45, containment_thresh=0.65)
    return persons, chairs, belongings


def analyze_library_image(image_path, view_mode="auto", iou_thresh=0.25, conf_thresh=0.22):
    try:
        import cv2
        from ultralytics import YOLO
    except ImportError as exc:
        return {"success": False, "error": f"Missing Python dependency: {exc}"}

    img = cv2.imread(str(image_path))
    if img is None:
        return {"success": False, "error": f"Could not read image: {image_path}"}

    orig_h, orig_w = img.shape[:2]
    resolved_view = detect_view_mode(image_path, view_mode)

    model_dir = Path(__file__).resolve().parent
    repo_root = model_dir.parent

    lib_weights = model_dir / "library_best.pt"
    if not lib_weights.exists():
        lib_weights = model_dir / "best.pt"

    coco_weights = repo_root / "yolo11s.pt"
    if not coco_weights.exists():
        coco_weights = repo_root / "yolov8s.pt"
    if not coco_weights.exists():
        coco_weights = repo_root / "yolov8n.pt"
    if not coco_weights.exists():
        coco_weights = Path("yolov8n.pt")

    lib_model = YOLO(str(lib_weights))
    coco_model = YOLO(str(coco_weights))

    # 1. Detect empty chairs using fine-tuned library model (full frame + 2x2 tiles for top/dense views)
    raw_empty = []
    lib_crops = [(0, 0, orig_w, orig_h)]
    if resolved_view == "top" or max(orig_w, orig_h) >= 600:
        lib_crops.extend([
            (0, 0, int(orig_w * 0.62), int(orig_h * 0.62)),
            (int(orig_w * 0.38), 0, orig_w, int(orig_h * 0.62)),
            (0, int(orig_h * 0.38), int(orig_w * 0.62), orig_h),
            (int(orig_w * 0.38), int(orig_h * 0.38), orig_w, orig_h),
        ])

    lib_full_conf = min(conf_thresh, 0.12) if resolved_view == "top" else max(0.18, conf_thresh - 0.02)
    lib_tile_conf = min(conf_thresh, 0.16) if resolved_view == "top" else max(0.24, conf_thresh + 0.02)

    for idx, (c0, r0, c1, r1) in enumerate(lib_crops):
        sub = img[r0:r1, c0:c1] if idx > 0 else img
        if sub is None or sub.size == 0:
            continue
        res = lib_model.predict(
            source=sub,
            imgsz=640,
            conf=lib_full_conf if idx == 0 else lib_tile_conf,
            iou=0.45,
            verbose=False,
        )
        if not res:
            continue
        for b in res[0].boxes:
            cls_id = int(b.cls[0].item())
            cls_name = str(lib_model.names.get(cls_id, "empty_chair")).lower()
            conf = float(b.conf[0].item())
            x1, y1, x2, y2 = b.xyxy[0].tolist()
            box = [
                max(0, int(round(x1 + c0))),
                max(0, int(round(y1 + r0))),
                min(orig_w, int(round(x2 + c0))),
                min(orig_h, int(round(y2 + r0))),
            ]
            bw = box[2] - box[0]
            bh = box[3] - box[1]
            min_area = 90 if resolved_view == "top" else 144
            if box_area(box) < min_area:
                continue
            # Filter false positives in side-view: ignore upper ceiling/balcony & thin vertical poles/edge slivers
            if resolved_view == "side":
                yc_norm = ((box[1] + box[3]) / 2.0) / max(1, orig_h)
                aspect = bh / float(max(1, bw))
                if yc_norm < 0.42 or aspect > 2.15 or bw < max(16, int(orig_w * 0.015)):
                    continue
            raw_empty.append({
                "box": box,
                "confidence": round(conf * 100.0, 1),
                "raw_class": cls_name,
            })

    empty_candidates = deduplicate_boxes(raw_empty, iou_thresh=0.35, containment_thresh=0.55)

    # 2. Detect persons, COCO chairs, and belongings for full/occupied marking
    persons, coco_chairs, belongings = run_tiled_coco(
        coco_model, img, orig_w, orig_h, conf_thresh=0.14 if resolved_view == "top" else max(0.15, conf_thresh - 0.05), view_mode=resolved_view
    )

    vacant_seats = []
    occupied_seats = []
    matched_persons = set()
    matched_coco_chairs = set()

    # 3. Validate each empty_chair candidate against detected persons / belongings
    for cand in empty_candidates:
        c_box = cand["box"]
        is_occupied = False
        occ_type = "none"
        max_iou = 0.0

        # If model itself explicitly predicted an occupied class
        if "occup" in cand.get("raw_class", "") or "full" in cand.get("raw_class", ""):
            is_occupied = True
            occ_type = "person"
            max_iou = 0.75

        if not is_occupied:
            for p_idx, p in enumerate(persons):
                score = calculate_chair_person_score(c_box, p["box"])
                if score > max_iou:
                    max_iou = score
                if score >= iou_thresh:
                    is_occupied = True
                    occ_type = "person"
                    matched_persons.add(p_idx)

        if not is_occupied:
            for item in belongings:
                _, cont, _, _, center_in = compute_overlap_metrics(c_box, item["box"])
                if cont >= 0.40 or center_in:
                    is_occupied = True
                    occ_type = item["type"]
                    max_iou = max(max_iou, cont)
                    break

        seat_obj = {
            "box": c_box,
            "row": "Top-View Desk" if resolved_view == "top" else "Side-View Desk",
            "status": "OCCUPIED" if is_occupied else "VACANT",
            "confidence": cand["confidence"],
            "occupantType": occ_type,
            "iou": round(max_iou, 2),
            "viewType": resolved_view,
        }
        if is_occupied:
            occupied_seats.append(seat_obj)
        else:
            vacant_seats.append(seat_obj)

    # 4. Inspect COCO chairs that didn't overlap any library_best candidate
    for ch_idx, ch in enumerate(coco_chairs):
        c_box = ch["box"]
        overlaps_existing = False
        for s in vacant_seats + occupied_seats:
            iou, cont, _, _, _ = compute_overlap_metrics(c_box, s["box"])
            if iou > 0.25 or cont > 0.45:
                overlaps_existing = True
                break
        if overlaps_existing:
            continue

        is_occ = False
        occ_type = "none"
        max_iou = 0.0
        for p_idx, p in enumerate(persons):
            score = calculate_chair_person_score(c_box, p["box"])
            if score > max_iou:
                max_iou = score
            if score >= iou_thresh:
                is_occ = True
                occ_type = "person"
                matched_persons.add(p_idx)

        if not is_occ:
            for item in belongings:
                _, cont, _, _, center_in = compute_overlap_metrics(c_box, item["box"])
                if cont >= 0.35 or center_in:
                    is_occ = True
                    occ_type = item["type"]
                    max_iou = max(max_iou, cont)
                    break

        matched_coco_chairs.add(ch_idx)
        if is_occ:
            occupied_seats.append({
                "box": c_box,
                "row": "Top-View Desk" if resolved_view == "top" else "Side-View Desk",
                "status": "OCCUPIED",
                "confidence": ch["confidence"],
                "occupantType": occ_type,
                "iou": round(max_iou, 2),
                "viewType": resolved_view,
            })
        elif resolved_view == "side" and ch["confidence"] >= 16.0:
            yc_norm = ((c_box[1] + c_box[3]) / 2.0) / max(1, orig_h)
            cw = max(1, c_box[2] - c_box[0])
            ch_h = max(1, c_box[3] - c_box[1])
            if yc_norm >= 0.42 and (ch_h / float(cw)) <= 2.15:
                vacant_seats.append({
                    "box": c_box,
                    "row": "Side-View Desk",
                    "status": "VACANT",
                    "confidence": ch["confidence"],
                    "occupantType": "none",
                    "iou": 0.0,
                    "viewType": resolved_view,
                })

    # 5. Unmatched persons -> seated occupied chair boxes (especially when person occludes chair)
    for p_idx, p in enumerate(persons):
        if p_idx in matched_persons:
            continue
        pb = p["box"]
        pw = max(1, pb[2] - pb[0])
        ph = max(1, pb[3] - pb[1])
        aspect = ph / float(pw)

        # Skip tall standing/walking figures in aisles or stairs
        if resolved_view == "side" and aspect > 2.25:
            continue

        # Seat region box around torso/lower body
        if resolved_view == "top":
            seat_box = pb
        else:
            seat_box = [
                max(0, pb[0] - int(pw * 0.06)),
                min(orig_h, pb[1] + int(ph * 0.22)),
                min(orig_w, pb[2] + int(pw * 0.06)),
                min(orig_h, pb[3] + int(ph * 0.08)),
            ]
        if seat_box[3] <= seat_box[1] + 6 or seat_box[2] <= seat_box[0] + 6:
            seat_box = pb

        # Avoid duplicating an existing seat
        if any(compute_overlap_metrics(seat_box, s["box"])[0] > 0.40 for s in occupied_seats):
            continue

        occupied_seats.append({
            "box": seat_box,
            "row": "Top-View Desk" if resolved_view == "top" else "Side-View Desk",
            "status": "OCCUPIED",
            "confidence": p["confidence"],
            "occupantType": "person",
            "iou": 0.85,
            "viewType": resolved_view,
        })

    # 6. Final deduplication and numbering
    vacant_seats = deduplicate_boxes(vacant_seats, iou_thresh=0.35, containment_thresh=0.55)
    occupied_seats = deduplicate_boxes(occupied_seats, iou_thresh=0.40, containment_thresh=0.60)

    # Sort vacant seats top-to-bottom / left-to-right and assign Seat #1..N
    vacant_seats.sort(key=lambda s: (round(s["box"][1] / 60), s["box"][0]))
    for i, s in enumerate(vacant_seats):
        s["id"] = f"Seat #{i + 1}"

    occupied_seats.sort(key=lambda s: (round(s["box"][1] / 60), s["box"][0]))
    for i, s in enumerate(occupied_seats):
        s["id"] = f"Full #{i + 1}"

    all_seats = vacant_seats
    empty_count = len(vacant_seats)
    occupied_count = len(occupied_seats)
    total_count = empty_count + occupied_count
    rate = f"{round((occupied_count / max(1, total_count)) * 100)}%" if total_count > 0 else "0%"

    return {
        "success": True,
        "viewType": resolved_view,
        "modelUsed": lib_weights.name,
        "totalSeats": total_count,
        "emptySeats": empty_count,
        "occupiedSeats": occupied_count,
        "occupancyRate": rate,
        "seats": all_seats,
        "boxes": [
            {"box": s["box"], "confidence": s["confidence"], "status": s["status"], "id": s["id"]}
            for s in all_seats
        ],
        "persons": [p["box"] for p in persons],
        "belongings": belongings,
        "imageDimensions": {"width": orig_w, "height": orig_h},
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Library Top & Side View Empty/Full Seat Detector")
    parser.add_argument("--image", required=True, help="Path to input image")
    parser.add_argument("--view", default="auto", choices=["auto", "top", "side"], help="Camera view mode")
    parser.add_argument("--iou", type=float, default=0.25, help="IoU threshold for occupancy")
    parser.add_argument("--conf", type=float, default=0.22, help="Confidence threshold")
    parser.add_argument("--json", action="store_true", help="Output JSON (always JSON)")
    args = parser.parse_args()

    out = analyze_library_image(args.image, view_mode=args.view, iou_thresh=args.iou, conf_thresh=args.conf)
    print(json.dumps(out))
