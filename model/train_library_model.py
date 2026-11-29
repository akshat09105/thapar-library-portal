#!/usr/bin/env python3
"""
Train a dedicated Library Seat Detection model (library_best.pt / library_best.onnx)
on the Roboflow ground_floor_dataset (covering both top-view and side-view library images).

IMPORTANT: Does NOT touch model/best.pt or public/best.onnx (preserved for CSED).
"""

import argparse
import os
import shutil
from pathlib import Path

os.environ.setdefault("YOLO_VERBOSE", "False")


def fix_data_yaml(dataset_dir: Path) -> Path:
    """Create a resolved data_resolved.yaml with absolute path for Ultralytics."""
    import yaml

    orig_yaml = dataset_dir / "data.yaml"
    data = yaml.safe_load(orig_yaml.read_text(encoding="utf-8"))
    data["path"] = str(dataset_dir.resolve())
    data["train"] = "train/images"
    data["val"] = "valid/images"
    if (dataset_dir / "test" / "images").exists() and any((dataset_dir / "test" / "images").iterdir()):
        data["test"] = "test/images"
    else:
        data.pop("test", None)

    resolved_yaml = dataset_dir / "data_resolved.yaml"
    resolved_yaml.write_text(yaml.safe_dump(data, sort_keys=False), encoding="utf-8")
    return resolved_yaml


def train_library_model(
    dataset_dir: str,
    base_weights: str = "yolov8n.pt",
    epochs: int = 50,
    imgsz: int = 640,
    batch: int = 8,
    export_onnx: bool = True,
):
    from ultralytics import YOLO

    repo_root = Path(__file__).resolve().parent.parent
    model_dir = Path(__file__).resolve().parent
    public_dir = repo_root / "public"
    dataset_path = Path(dataset_dir)

    resolved_yaml = fix_data_yaml(dataset_path)
    weights_path = Path(base_weights)
    if not weights_path.exists():
        candidate = repo_root / base_weights
        if candidate.exists():
            weights_path = candidate

    print(f"[+] Training library model from {weights_path} on {resolved_yaml}")
    print(f"[+] Epochs={epochs}, imgsz={imgsz}, batch={batch}")

    model = YOLO(str(weights_path))
    runs_project = dataset_path.parent / "yolo_runs"

    results = model.train(
        data=str(resolved_yaml),
        epochs=epochs,
        imgsz=imgsz,
        batch=batch,
        patience=20,
        freeze=10,
        optimizer="AdamW",
        lr0=0.0008,
        lrf=0.05,
        warmup_epochs=2.0,
        cos_lr=True,
        mosaic=0.0,
        mixup=0.0,
        degrees=0.0,
        scale=0.15,
        fliplr=0.5,
        flipud=0.0,
        hsv_s=0.25,
        hsv_v=0.25,
        workers=0,
        cache=True,
        project=str(runs_project),
        name="library_ground_floor",
        exist_ok=True,
        verbose=True,
    )

    best_pt = Path(results.save_dir) / "weights" / "best.pt"
    if not best_pt.exists():
        best_pt = Path(results.save_dir) / "weights" / "last.pt"

    target_pt = model_dir / "library_best.pt"
    shutil.copy2(best_pt, target_pt)
    print(f"[OK] Saved library weights to {target_pt}")

    if export_onnx:
        trained = YOLO(str(target_pt))
        exported = Path(trained.export(format="onnx", imgsz=imgsz, simplify=False))
        target_onnx_model = model_dir / "library_best.onnx"
        target_onnx_public = public_dir / "library_best.onnx"
        if exported.resolve() != target_onnx_model.resolve():
            shutil.copy2(exported, target_onnx_model)
        if public_dir.exists() and exported.resolve() != target_onnx_public.resolve():
            shutil.copy2(exported, target_onnx_public)
        print(f"[OK] Exported ONNX to {target_onnx_model} and {target_onnx_public}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Train Thapar Library Seat Detector")
    parser.add_argument(
        "--dataset",
        default=r"C:\Users\jasmi\.gemini\antigravity\brain\bc9d5cf1-927e-490a-82de-b1663ec3a2ec\scratch\ground_floor_dataset",
        help="Path to downloaded Roboflow YOLO dataset",
    )
    parser.add_argument("--weights", default="yolov8n.pt", help="Base pretrained weights")
    parser.add_argument("--epochs", type=int, default=50, help="Training epochs")
    parser.add_argument("--imgsz", type=int, default=640, help="Image size")
    parser.add_argument("--batch", type=int, default=8, help="Batch size")
    parser.add_argument("--no-onnx", action="store_true", help="Skip ONNX export")
    args = parser.parse_args()

    train_library_model(
        dataset_dir=args.dataset,
        base_weights=args.weights,
        epochs=args.epochs,
        imgsz=args.imgsz,
        batch=args.batch,
        export_onnx=not args.no_onnx,
    )
