# Thapar Smart Library Portal

An automated library seat allocation, RFID gate turnstile simulation, and AI-powered empty seat detection platform built for **Thapar Institute of Engineering & Technology** (Course **UCS 503** — Team **CTRL-C**, Group **3C44**).

---

## Key Features

1. **Multi-Terminal Web Portal**
   - **Main Directory & Community Vision ([index.html](index.html))**: Central hub linking all terminals, hosting the crowdsourced live empty-seat finder, and displaying the **2D Map of Ground Floor** (`ground_floor_2d_map.jpg`).
   - **Student Terminal ([student.html](student.html))**: `@thapar.edu` OTP login, interactive multi-floor seat maps (Ground, 1st, 2nd, 3rd floors across 8 zones), 3-minute reservation hold (18s in Fast Demo mode), break grace timers (10/20/30 min), and ghost-seat reporting.
   - **Gate Turnstile Simulator ([gate.html](gate.html))**: Simulates physical RFID card swipes (`T-GATE-01`) to confirm pending reservations on entry, resume sessions after breaks, or release seats on exit.
   - **Librarian Workspace ([librarian.html](librarian.html))**: Staff dashboard (passcode: `LIBSTAFF`) for live occupancy monitoring, walk-in guest overrides, manual seat clearance, gate exit reconciliation, and resolving ghost-seat reports.

2. **Relational SQLite Backend with ACID Transactions**
   - Powered by Node.js, Express, and `better-sqlite3` in **WAL (Write-Ahead Logging)** mode ([server.js](server.js), [database.js](database.js), [schema.sql](schema.sql)).
   - Atomic SQLite transactions prevent double-booking under concurrent requests.
   - Background 1-second worker automatically expires unclaimed 3-minute holds and overstayed break timers, logging audit events and queuing email notifications.

3. **Dual-Engine AI Empty Seat Detection**
   - **Server-Side Python / YOLO**:
     - `model/library_seat_detector.py`: Dual-view (top & side) library detector combining fine-tuned `model/library_best.pt` with tiled COCO YOLOv8n/YOLO11s (`yolov8n.pt` / `yolo11s.pt`) to detect vacant chairs, seated persons, and belongings (laptops, backpacks).
     - `count_empty_seats.py`: Top-view empty seat counter using `model/best.pt` for CSED Building images.
     - `model/yolo_seat_detector.py`: Side-angled CCTV occupancy detector using perspective spatial IoU and NMS deduplication.
     - `model/model_architecture.py` & `model/train_seat_model.py`: Custom PyTorch `PerspectiveSeatNet` multi-scale FPN architecture and synthetic training pipeline.
   - **In-Browser Fallback (Serverless / Vercel)**:
     - `communityPortal.js`: Runs `public/best.onnx` and `public/library_best.onnx` directly in the browser via **ONNX Runtime Web (WASM)** alongside TensorFlow.js COCO-SSD.
     - `seatVision.js`: Browser canvas HUD visualizer with TensorFlow.js COCO-SSD and perspective heuristics.

4. **Crowdsourced Campus Seat Bounties**
   - Covers 4 campus locations: **CSED Building**, **Library Ground Floor**, **Library 1st Floor**, and **Library 2nd Floor**.
   - **Contributors** upload hall photos, run AI detection, and earn **₹3.00** per upload into their contributor purse.
   - **Students** view numbered vacant seats on the uploaded image and reserve a specific desk for 10 minutes using their `@thapar.edu` email.

---

## Project Structure

```text
thapar-library-portal/
├── server.js                  # Express server, REST APIs, security middleware, 1s timeout worker
├── database.js                # SQLite WAL initialization, schema, atomic transactions
├── schema.sql                 # Relational SQL schema reference
├── api/index.js               # Vercel serverless entrypoint
├── index.html                 # Main portal, community vision UI, 2D ground floor map
├── student.html               # Student reservation & floor-grid terminal
├── gate.html                  # RFID gate turnstile simulator
├── librarian.html             # Staff monitoring & override dashboard
├── communityPortal.js         # Crowdsourced vision UI + in-browser ONNX Runtime Web inference
├── seatVision.js              # Perspective HUD visualizer + TF.js COCO-SSD fallback
├── count_empty_seats.py       # Top-view empty seat counter (best.pt)
├── public/                    # Static assets served by Express / Vercel (HTML, JS, ONNX, OpenAPI, images)
├── model/
│   ├── library_seat_detector.py  # Dual-view (top & side) library seat/person detector
│   ├── yolo_seat_detector.py     # YOLOv8 side-angle detector
│   ├── seat_detector.py          # Perspective IoU reference engine
│   ├── model_architecture.py     # Custom PyTorch PerspectiveSeatNet (FPN)
│   ├── train_seat_model.py       # PerspectiveSeatNet training script
│   ├── train_library_model.py    # Roboflow dataset fine-tuning & ONNX export
│   ├── best.pt / best.onnx       # CSED top-view empty seat weights
│   └── library_best.pt / .onnx   # Library dual-view weights
├── Dockerfile / docker-compose.yml
├── render.yaml / vercel.json / Procfile
├── DEPLOYMENT.md              # Detailed cloud & VPS deployment guide
└── docs/DEVELOPMENT_LOG.md    # Project development journal
```

---

## Getting Started

### Prerequisites
- **Node.js** `>= 18.0.0`
- **Python 3** *(optional — required only for server-side YOLO inference; without it, the app automatically falls back to in-browser ONNX / TF.js)*:
  ```bash
  pip install ultralytics opencv-python torch pyyaml
  ```

### Local Setup

1. **Install Node dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment variables (optional):**
   Copy `.env.example` to `.env` if you want to customize settings:
   ```env
   PORT=3000
   NODE_ENV=development
   # DB_PATH=./library.db
   # RESEND_API_KEY=your_resend_api_key
   # PYTHON_PATH=/path/to/python
   ```
   *(If `RESEND_API_KEY` is not set, OTPs are still stored in SQLite and logged to the mock email queue.)*

3. **Start the server:**
   ```bash
   npm start
   # or for auto-reload during development:
   npm run dev
   ```

4. **Open in browser:**
   - Main Portal: `http://localhost:3000/`
   - Student Terminal: `http://localhost:3000/student.html`
   - Gate Simulator: `http://localhost:3000/gate.html`
   - Librarian Terminal: `http://localhost:3000/librarian.html` *(Passcode: `LIBSTAFF`)*

---

## REST API Overview

Full OpenAPI spec is available at [public/openapi.json](public/openapi.json).

| Category | Endpoints |
| :--- | :--- |
| **Health** | `GET /health`, `GET /api/health` |
| **Auth (OTP)** | `POST /api/auth/send-otp`, `POST /api/auth/verify-otp` |
| **Seat Booking** | `GET /api/state`, `POST /api/reserve`, `POST /api/check-in`, `POST /api/checkout`, `POST /api/request-break`, `POST /api/demo-speed` |
| **Gate & Staff** | `POST /api/gate/tap`, `POST /api/reconcile-exit`, `POST /api/override/entry`, `POST /api/override/exit`, `POST /api/override/clear-seat` |
| **Reports & Logs** | `POST /api/reports/create`, `POST /api/reports/resolve`, `POST /api/logs/clear` |
| **AI Vision** | `POST /api/vision/detect`, `GET /api/ai/model-info`, `POST /api/ai/detect-seats` |
| **Community** | `GET /api/community/state`, `POST /api/community/contributor/auth`, `POST /api/community/contribute`, `POST /api/community/book`, `POST /api/community/donate` |

---

## Deployment

- **Docker Compose**:
  ```bash
  docker compose up -d --build
  ```
  Persists SQLite data in the `thapar_library_storage` volume at `/app/data/library.db`.
- **Render / Railway / Vercel**: Pre-configured via `render.yaml`, `Procfile`, and `vercel.json` (`/api/*` -> `api/index.js`). See [DEPLOYMENT.md](DEPLOYMENT.md) for full instructions.
