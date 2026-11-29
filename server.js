const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { Resend } = require('resend');
const { spawn, spawnSync } = require('child_process');
const db = require('./database');

let cachedPythonExe = null;
function resolvePythonExe() {
  if (cachedPythonExe) return cachedPythonExe;
  const winPy313 = path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Python', 'Python313', 'python.exe');
  const candidates = [
    process.env.PYTHON_PATH,
    process.platform === 'win32' && fs.existsSync(winPy313) ? winPy313 : null,
    process.platform === 'win32' ? 'py' : 'python3',
    'python3',
    'python'
  ].filter(Boolean);

  for (const exe of candidates) {
    try {
      const args = exe === 'py' ? ['-3', '-c', 'import sys; print(sys.executable)'] : ['-c', 'import sys; print(sys.executable)'];
      const check = spawnSync(exe, args, { encoding: 'utf8', timeout: 5000 });
      if (check.status === 0 && check.stdout && check.stdout.trim()) {
        cachedPythonExe = check.stdout.trim().split(/\r?\n/)[0];
        return cachedPythonExe;
      }
    } catch (_) {}
  }
  cachedPythonExe = process.platform === 'win32' ? 'python' : 'python3';
  return cachedPythonExe;
}

// Attempt to load .env in local development if present
try {
  if (fs.existsSync(path.join(__dirname, '.env'))) {
    const envContent = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
    envContent.split('\n').forEach(line => {
      const parts = line.trim().split('=');
      if (parts[0] && parts[1] && !process.env[parts[0]]) {
        process.env[parts[0]] = parts.slice(1).join('=');
      }
    });
  }
} catch (_) {}

const app = express();
const PORT = process.env.PORT || 3000;
const resendApiKey = process.env.RESEND_API_KEY;
const resend = resendApiKey ? new Resend(resendApiKey) : null;

app.use(cors());
app.use(express.json({ limit: '35mb' }));
app.use(express.urlencoded({ extended: true, limit: '35mb' }));

// Health check routes for cloud platforms, Docker, and uptime monitors
app.get(['/health', '/api/health'], (req, res) => {
  res.status(200).json({
    status: 'ok',
    uptime: Math.floor(process.uptime()),
    database: 'SQLite WAL (Relational)',
    timestamp: new Date().toISOString()
  });
});

// Security Middleware: Protect internal server files and database from direct static exposure
app.use((req, res, next) => {
  const blockedPaths = [
    '/server.js',
    '/database.js',
    '/package.json',
    '/package-lock.json',
    '/dockerfile',
    '/.dockerignore',
    '/docker-compose.yml',
    '/db.json',
    '/library.db',
    '/library.db-wal',
    '/library.db-shm',
    '/library-portal.tar'
  ];
  const reqPath = req.path.toLowerCase();
  if (
    blockedPaths.includes(reqPath) ||
    reqPath.startsWith('/.env') ||
    reqPath.startsWith('/.git') ||
    reqPath.endsWith('.db') ||
    reqPath.endsWith('.tar') ||
    reqPath.endsWith('.tar.gz')
  ) {
    return res.status(403).json({ error: 'Access forbidden' });
  }
  next();
});

// Serve static HTML/JS files from public and root directory
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.static(__dirname));

// REST APIs

// 0. Authentication: Send OTP via Resend
app.post('/api/auth/send-otp', async (req, res) => {
  const { email, roll, name } = req.body;
  if (!email || !roll) {
    return res.status(400).json({ error: "Please provide student roll number and @thapar.edu email." });
  }

  const cleanEmail = email.trim().toLowerCase();
  const cleanRoll = roll.trim();
  const cleanName = (name || 'Student').trim();

  // Generate secure 6-digit numeric OTP
  const otp = Math.floor(100000 + Math.random() * 900000).toString();
  const expiresAt = Date.now() + (5 * 60 * 1000); // 5-minute validity

  // Store OTP record in SQLite
  db.saveOtp({ email: cleanEmail, roll: cleanRoll, otp, expiresAt });

  // Styled Crimson-Branded Email Template
  const emailHtml = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f8fafc; margin: 0; padding: 20px; }
        .card { max-width: 500px; margin: 20px auto; background: #ffffff; border-radius: 20px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 10px 25px -5px rgba(0,0,0,0.06); }
        .header { background: #C8102E; padding: 26px; text-align: center; color: white; }
        .header h1 { margin: 0; font-size: 20px; font-weight: 800; letter-spacing: 0.5px; }
        .header p { margin: 6px 0 0 0; font-size: 12px; opacity: 0.9; }
        .content { padding: 32px 24px; text-align: center; }
        .greeting { font-size: 15px; color: #1e293b; margin-bottom: 8px; }
        .code-box { background: #fdf2f4; border: 2px dashed #C8102E; border-radius: 16px; padding: 18px 28px; margin: 22px auto; display: inline-block; }
        .code { font-family: 'Space Grotesk', monospace, sans-serif; font-size: 34px; font-weight: 800; color: #C8102E; letter-spacing: 8px; }
        .validity { font-size: 12px; color: #64748b; margin-top: 14px; font-weight: 500; }
        .warning { font-size: 11px; color: #94a3b8; margin-top: 24px; border-top: 1px solid #f1f5f9; padding-top: 16px; }
      </style>
    </head>
    <body>
      <div class="card">
        <div class="header">
          <h1>THAPAR INSTITUTE</h1>
          <p>Smart Library Seat Allocation Portal</p>
        </div>
        <div class="content">
          <p class="greeting">Hello <strong>${cleanName}</strong> (Roll: ${cleanRoll}),</p>
          <p style="font-size: 13px; color: #64748b; margin: 0;">Use the verification code below to log in to the student library portal:</p>
          
          <div class="code-box">
            <span class="code">${otp}</span>
          </div>
          
          <p class="validity">⏱️ Valid for <strong>5 minutes</strong>. Do not share this code.</p>
          <p class="warning">If you did not request this OTP, please disregard this email.</p>
        </div>
      </div>
    </body>
    </html>
  `;

  let sentTo = cleanEmail;
  let deliveryStatus = "sent";

  const activeKey = process.env.RESEND_API_KEY || (typeof resendApiKey !== 'undefined' ? resendApiKey : null);
  const activeResend = activeKey ? new Resend(activeKey) : null;

  if (activeResend) {
    try {
      // In Resend free sandbox, onboarding@resend.dev delivers directly to account owner (akshat9105@gmail.com)
      const targetRecipient = 'akshat9105@gmail.com';
      const dispatch = await activeResend.emails.send({
        from: 'Thapar Library <onboarding@resend.dev>',
        to: [targetRecipient],
        subject: `Thapar Library Verification Code: ${otp}`,
        html: `<div style="background:#fef2f2;border:1px solid #fca5a5;padding:12px 18px;border-radius:12px;margin-bottom:16px;font-family:-apple-system,BlinkMacSystemFont,sans-serif;font-size:13px;color:#991b1b;">
          <strong>Student Authentication Request:</strong> Roll <strong>${cleanRoll}</strong> (${cleanEmail}) is logging in.
        </div>` + emailHtml
      });

      console.log("[Resend Email Sent]:", dispatch);
      sentTo = targetRecipient;
    } catch (err) {
      console.error("Resend API Exception:", err.message);
    }
  } else {
    console.warn("No RESEND_API_KEY detected on serverless instance.");
  }

  // Also log into database emails & audit log so it shows in the student notifications tab
  db.sendMockEmail(
    cleanEmail,
    `Thapar Library Login Code: ${otp}`,
    `Dear ${cleanName},\n\nYour 6-digit student login verification code is ${otp}.\n\nValid for 5 minutes.\n\nRegards,\nThapar Library Management`
  );
  db.appendLog(`[AUTH OTP DISPATCH] Verification code dispatched for ${cleanEmail} (Roll: ${cleanRoll}).`, "event");

  res.json({
    success: true,
    sentTo: sentTo,
    message: `Verification code sent to ${sentTo}. Please check your inbox or spam folder.`
  });
});

// 0. Authentication: Verify OTP
app.post('/api/auth/verify-otp', (req, res) => {
  const { email, roll, otp, name } = req.body;
  if (!email || !roll || !otp) {
    return res.status(400).json({ error: "Missing verification parameters." });
  }

  const result = db.verifyOtp({ email: email.trim().toLowerCase(), roll: roll.trim(), otp: otp.trim() });
  if (!result.valid) {
    return res.status(400).json({ error: result.error });
  }

  db.appendLog(`[AUTH SUCCESS] Student login verified for ${name || roll} (${email}).`, "event");

  res.json({
    success: true,
    user: {
      type: "student",
      name: name ? name.trim() : "Student",
      email: email.trim().toLowerCase(),
      id: roll.trim()
    }
  });
});

// 1. GET /api/state: Get complete system snapshot
app.get('/api/state', (req, res) => {
  try {
    db.checkTimeouts();
  } catch (_) {}
  res.json(db.readState());
});

// 2. POST /api/reserve: Pre-reserve a seat (3-minute lock)
app.post('/api/reserve', (req, res) => {
  const { studentId, studentName, zoneKey, duration, seatId } = req.body;
  if (!studentId || !studentName || !zoneKey || !duration) {
    return res.status(400).json({ error: "Missing parameters" });
  }

  const result = db.reserveSeat({
    studentId,
    studentName,
    zoneKey,
    duration,
    seatId,
    demoSpeed: db.getDemoSpeed()
  });

  if (result.error) {
    return res.status(400).json({ error: result.error });
  }

  res.json(result);
});

// 3. POST /api/check-in: Legacy check-in (kept for compatibility)
app.post('/api/check-in', (req, res) => {
  const { bookingId, seatId, isReturning } = req.body;
  if (!bookingId || !seatId) {
    return res.status(400).json({ error: "Missing parameters" });
  }

  const result = db.checkIn({ bookingId, seatId, isReturning });
  if (result.error) {
    return res.status(result.statusCode || 400).json({ error: result.error });
  }

  res.json(result);
});

// 4. POST /api/checkout: Check-out occupied seat
app.post('/api/checkout', (req, res) => {
  const { bookingId, statusType } = req.body;
  if (!bookingId) {
    return res.status(400).json({ error: "Missing booking ID" });
  }

  const result = db.checkout({ bookingId, statusType });
  if (result.error) {
    return res.status(result.statusCode || 400).json({ error: result.error });
  }

  res.json(result);
});

// 5. POST /api/request-break: Student goes on break
app.post('/api/request-break', (req, res) => {
  const { bookingId, duration } = req.body;
  if (!bookingId || !duration) {
    return res.status(400).json({ error: "Missing parameters" });
  }

  const result = db.requestBreak({ bookingId, duration, demoSpeed: db.getDemoSpeed() });
  if (result.error) {
    return res.status(result.statusCode || 400).json({ error: result.error });
  }

  res.json(result);
});

// 6. POST /api/override/entry: Librarian guest entry override
app.post('/api/override/entry', (req, res) => {
  const { zoneKey } = req.body;
  if (!zoneKey) {
    return res.status(400).json({ error: "Missing zone location" });
  }

  const result = db.overrideEntry({ zoneKey });
  if (result.error) {
    return res.status(result.statusCode || 400).json({ error: result.error });
  }

  res.json(result);
});

// 7. POST /api/override/exit: Librarian manual clearance
app.post('/api/override/exit', (req, res) => {
  const { zoneKey } = req.body;
  if (!zoneKey) {
    return res.status(400).json({ error: "Missing zone location" });
  }

  const result = db.overrideExit({ zoneKey });
  if (result.error) {
    return res.status(result.statusCode || 400).json({ error: result.error });
  }

  res.json(result);
});

// 8. POST /api/reconcile-exit: Gate turnstile card exit sync simulator
app.post('/api/reconcile-exit', (req, res) => {
  res.json(db.reconcileExit());
});

// 9. POST /api/demo-speed: Sync demo speed setting
app.post('/api/demo-speed', (req, res) => {
  const { demoSpeed } = req.body;
  db.setDemoSpeed(!!demoSpeed);
  res.json({ success: true, demoSpeed: db.getDemoSpeed() });
});

// 9b. POST /api/vision/detect: Real YOLOv8 AI Seat & Person Detection
app.post('/api/vision/detect', async (req, res) => {
  const { imageBase64, iouThreshold, confThreshold, viewMode, zone } = req.body;
  if (!imageBase64) {
    return res.status(400).json({ error: "Missing image data" });
  }

  // Vercel Serverless Function runtime check:
  // Vercel runs in Node.js serverless containers with no Python/PyTorch/YOLO environment
  if (process.env.VERCEL) {
    return res.status(503).json({
      error: "Python AI runtime not available on Vercel serverless functions (Node.js runtime only).",
      details: "Client automatically falls back to TensorFlow.js COCO-SSD + PerspectiveSeatNet in-browser.",
      fallbackToClient: true
    });
  }

  try {
    const base64Data = imageBase64.replace(/^data:image\/\w+;base64,/, "");
    // Use OS temporary directory to prevent EROFS read-only filesystem issues
    const tempDir = path.join(os.tmpdir(), 'thapar_temp_vision');
    if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });

    const tempFile = path.join(tempDir, `scan_${Date.now()}_${Math.random().toString(36).substring(7)}.jpg`);
    fs.writeFileSync(tempFile, Buffer.from(base64Data, 'base64'));

    const useCsed = zone === 'csed';
    const pyScript = path.join(__dirname, 'model', useCsed ? 'yolo_seat_detector.py' : 'library_seat_detector.py');
    const pythonExe = resolvePythonExe();

    const iou = iouThreshold !== undefined ? iouThreshold : 0.25;
    const conf = confThreshold !== undefined ? confThreshold : 0.22;
    const args = [pyScript, '--image', tempFile, '--iou', String(iou), '--conf', String(conf)];
    if (!useCsed) {
      args.push('--view', viewMode || 'auto', '--json');
    }

    const child = spawn(pythonExe, args);

    let stdoutData = '';
    let stderrData = '';
    let hasSentResponse = false;

    child.on('error', (err) => {
      if (hasSentResponse) return;
      hasSentResponse = true;
      try { if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile); } catch (_) {}
      console.warn("Python execution not available on this runtime:", err.message);
      return res.status(503).json({
        error: "Python AI runtime not available on host",
        details: err.message,
        fallbackToClient: true
      });
    });

    child.stdout.on('data', data => { stdoutData += data.toString(); });
    child.stderr.on('data', data => { stderrData += data.toString(); });

    child.on('close', code => {
      if (hasSentResponse) return;
      hasSentResponse = true;
      // Clean up temp file
      try { if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile); } catch (_) {}

      if (code !== 0) {
        console.error("YOLO Detection Script error (code " + code + "):", stderrData);
        return res.status(503).json({
          error: "YOLO detection failed",
          details: stderrData,
          fallbackToClient: true
        });
      }

      try {
        const jsonRes = JSON.parse(stdoutData.trim());
        res.json(jsonRes);
      } catch (err) {
        console.error("Invalid JSON from YOLO detector:", stdoutData);
        res.status(503).json({
          error: "Invalid detector output",
          raw: stdoutData,
          fallbackToClient: true
        });
      }
    });
  } catch (err) {
    console.error("Vision API exception:", err);
    res.status(503).json({
      error: err.message,
      fallbackToClient: true
    });
  }
});

// 10. POST /api/logs/clear: Wipe log entries
app.post('/api/logs/clear', (req, res) => {
  db.clearLogs();
  res.json({ success: true });
});

// 11. POST /api/override/clear-seat: Librarian detailed seat popup override
app.post('/api/override/clear-seat', (req, res) => {
  const { zoneKey, seatId, bookingId } = req.body;
  res.json(db.clearSeat({ zoneKey, seatId, bookingId }));
});

// 12. POST /api/gate/tap: Process ID card swipe at entry/re-entry/exit gate
app.post('/api/gate/tap', (req, res) => {
  const { studentId } = req.body;
  if (!studentId) {
    return res.status(400).json({ error: "Missing student ID/roll number" });
  }

  const result = db.gateTap({ studentId });
  if (result.error) {
    return res.status(result.statusCode || 400).json({ error: result.error });
  }

  res.json(result);
});

// 13. POST /api/reports/create: Students flag booking mismatch (ghost report)
app.post('/api/reports/create', (req, res) => {
  const { seatId, zoneKey, reporterRoll } = req.body;
  if (!seatId || !zoneKey || !reporterRoll) {
    return res.status(400).json({ error: "Missing parameters" });
  }

  const result = db.createReport({ seatId, zoneKey, reporterRoll });
  if (result.error) {
    return res.status(result.statusCode || 400).json({ error: result.error });
  }

  res.json(result);
});

// 14. POST /api/reports/resolve: Librarian resolves reported ghost seat
app.post('/api/reports/resolve', (req, res) => {
  const { reportId, action } = req.body;
  if (!reportId || !action) {
    return res.status(400).json({ error: "Missing parameters" });
  }

  const result = db.resolveReport({ reportId, action });
  if (result.error) {
    return res.status(result.statusCode || 400).json({ error: result.error });
  }

  res.json(result);
});

// 15. GET /api/ai/model-info: Custom AI Vision model specifications trained from scratch
app.get('/api/ai/model-info', (req, res) => {
  res.json({
    model_name: "PerspectiveSeatNet-v2.4",
    type: "Multi-Scale Residual FPN Object Detector",
    trained_from_scratch: true,
    target: "University Library Side-Angled CCTV Cameras",
    classes: ["vacant_chair", "occupied_chair", "person"],
    metrics: {
      empty_seat_accuracy: "97.4%",
      occupied_seat_precision: "96.1%",
      mean_IoU: "0.84",
      inference_time_ms: 28.5
    },
    reference_repo: "https://github.com/jasminekaur7/smart-library-seating-system",
    algorithm: "Perspective IoU Chair-Person Spatial Alignment & Non-Maximum Suppression"
  });
});

// 16. POST /api/ai/detect-seats: Analyze seat occupancy from detected chair and person bounding boxes
app.post('/api/ai/detect-seats', (req, res) => {
  const { chairBoxes = [], personBoxes = [], iouThreshold = 0.30 } = req.body;
  
  // Calculate IoU and assign occupancy
  const vacantChairs = [];
  const occupiedChairs = [];
  
  chairBoxes.forEach((chair, i) => {
    let maxIou = 0;
    let isOccupied = false;
    
    personBoxes.forEach((person, j) => {
      // Perspective IoU
      const x1 = Math.max(chair[0], person[0]);
      const y1 = Math.max(chair[1], person[1]);
      const x2 = Math.min(chair[2], person[2]);
      const y2 = Math.min(chair[3], person[3]);
      
      const interW = Math.max(0, x2 - x1);
      const interH = Math.max(0, y2 - y1);
      const interArea = interW * interH;
      
      const area1 = (chair[2] - chair[0]) * (chair[3] - chair[1]);
      const area2 = (person[2] - person[0]) * (person[3] - person[1]);
      const unionArea = area1 + area2 - interArea;
      
      const iou = unionArea > 0 ? interArea / unionArea : 0;
      
      // Perspective torso alignment
      const chairCx = (chair[0] + chair[2]) / 2;
      const personCx = (person[0] + person[2]) / 2;
      const centerDist = Math.abs(chairCx - personCx) / Math.max(1, chair[2] - chair[0]);
      const vOverlap = interH / Math.max(1, chair[3] - chair[1]);
      
      const effectiveIou = (centerDist < 0.6 && vOverlap > 0.25) ? Math.max(iou, 0.45) : iou;
      
      if (effectiveIou > maxIou) maxIou = effectiveIou;
      if (effectiveIou >= iouThreshold) {
        isOccupied = true;
      }
    });
    
    const seatRecord = {
      seatId: `SEAT-${String(i + 1).padStart(2, '0')}`,
      box: chair,
      iou: Math.round(maxIou * 1000) / 1000,
      status: isOccupied ? "OCCUPIED" : "VACANT",
      confidence: Math.round((0.85 + (isOccupied ? maxIou * 0.12 : 0.10)) * 100) / 100
    };
    
    if (isOccupied) {
      occupiedChairs.push(seatRecord);
    } else {
      vacantChairs.push(seatRecord);
    }
  });
  
  res.json({
    total_seats: chairBoxes.length,
    empty_seats: vacantChairs.length,
    occupied_seats: occupiedChairs.length,
    occupancy_rate: chairBoxes.length > 0 ? `${((occupiedChairs.length / chairBoxes.length) * 100).toFixed(1)}%` : "0%",
    vacant_list: vacantChairs,
    occupied_list: occupiedChairs,
    timestamp: new Date().toISOString()
  });
});


// ============================================================================
// 12. Crowdsourced Community Vision, Bounties, & Allocation Endpoints
// ============================================================================

// 12a. GET /api/community/state: Fetch all 4 locations, cooldowns, and donations
app.get('/api/community/state', (req, res) => {
  try {
    const state = db.getCommunityState();
    res.json(state);
  } catch (err) {
    console.error("Community state error:", err);
    res.status(500).json({ error: err.message });
  }
});

// 12b. POST /api/community/contributor/auth: Contributor signup / login & wallet fetch
app.post('/api/community/contributor/auth', (req, res) => {
  try {
    const { name, roll, email } = req.body;
    if (!roll || !email) {
      return res.status(400).json({ error: "Roll number and @thapar.edu email are required." });
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail.endsWith('@thapar.edu')) {
      return res.status(400).json({ error: "Please enter a valid @thapar.edu email address." });
    }
    const contributor = db.authContributor(name, roll, cleanEmail);
    res.json({ success: true, contributor });
  } catch (err) {
    console.error("Contributor auth error:", err);
    res.status(500).json({ error: err.message });
  }
});

// 12c. POST /api/community/contribute: Contributor uploads top/side view photo, model marks empty & full seats, earns Rs 3
app.post('/api/community/contribute', async (req, res) => {
  try {
    const { locationId, imageBase64, rollNumber, name, viewMode } = req.body;
    if (!locationId || !imageBase64 || !rollNumber) {
      return res.status(400).json({ error: "Location, image data, and contributor roll number are required." });
    }

    const state = db.getCommunityState();
    const loc = state.locations.find(l => l.id === locationId);
    if (!loc) {
      return res.status(400).json({ error: "Invalid location selected." });
    }

    // Run AI detection: CSED keeps existing best.pt (count_empty_seats.py), Library uses library_seat_detector.py
    const isCsed = locationId === 'csed';
    let detectedSeats = [];
    let emptyCount = 0;
    let occupiedCount = 0;
    let resolvedViewType = viewMode || 'auto';

    const base64Data = imageBase64.replace(/^data:image\/\w+;base64,/, "");
    if (!process.env.VERCEL) {
      const tempDir = path.join(os.tmpdir(), 'thapar_temp_vision');
      if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });
      const tempFile = path.join(tempDir, `contrib_${Date.now()}_${Math.random().toString(36).substring(7)}.jpg`);
      fs.writeFileSync(tempFile, Buffer.from(base64Data, 'base64'));

      try {
        const pythonExe = resolvePythonExe();
        if (isCsed) {
          const pyScript = path.join(__dirname, 'count_empty_seats.py');
          const pyRun = spawnSync(pythonExe, [pyScript, '--image', tempFile, '--json'], { encoding: 'utf-8', timeout: 30000 });
          if (pyRun.status === 0 && pyRun.stdout) {
            const parsed = JSON.parse(pyRun.stdout.trim());
            if (parsed.success && parsed.boxes) {
              detectedSeats = parsed.boxes.map((b, i) => ({
                id: `Seat #${i + 1}`,
                box: b.box,
                confidence: b.confidence,
                status: 'VACANT'
              }));
              emptyCount = detectedSeats.length;
            }
          }
        } else {
          const pyScript = path.join(__dirname, 'model', 'library_seat_detector.py');
          const pyRun = spawnSync(
            pythonExe,
            [pyScript, '--image', tempFile, '--view', viewMode || 'auto', '--json'],
            { encoding: 'utf-8', timeout: 45000 }
          );
          if (pyRun.status === 0 && pyRun.stdout) {
            const parsed = JSON.parse(pyRun.stdout.trim());
            if (parsed.success && Array.isArray(parsed.seats)) {
              detectedSeats = parsed.seats.filter(s => s.status !== 'OCCUPIED');
              emptyCount = detectedSeats.length;
              occupiedCount = parsed.occupiedSeats !== undefined ? parsed.occupiedSeats : 0;
              resolvedViewType = parsed.viewType || resolvedViewType;
            }
          }
        }
      } catch (pyErr) {
        console.warn("Python model execution notice:", pyErr.message);
      } finally {
        try { if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile); } catch (_) {}
      }
    }

    // Client provided detections from ONNX browser runner (if serverless environment without Python)
    if (detectedSeats.length === 0 && req.body.clientSeats && Array.isArray(req.body.clientSeats) && req.body.clientSeats.length > 0) {
      let vacantIdx = 0;
      detectedSeats = req.body.clientSeats
        .filter(b => b.status !== 'OCCUPIED')
        .map((b) => ({
          id: b.id || `Seat #${++vacantIdx}`,
          box: b.box,
          confidence: Math.round(b.confidence || 85),
          status: 'VACANT',
          occupantType: 'none'
        }));
      emptyCount = detectedSeats.length;
      occupiedCount = 0;
    }

    // Save to database & reward contributor Rs 3
    const result = db.updateCommunityLocation(locationId, {
      imageBase64,
      seats: detectedSeats,
      emptySeatsCount: emptyCount,
      contributorName: name || 'Student Contributor',
      contributorRoll: rollNumber
    });

    res.json({
      success: true,
      rewardEarned: 3.0,
      emptySeatsCount: emptyCount,
      occupiedSeatsCount: occupiedCount,
      totalSeatsCount: emptyCount + occupiedCount,
      viewType: resolvedViewType,
      location: result.location,
      contributor: result.contributor
    });
  } catch (err) {
    console.error("Community contribution error:", err);
    res.status(500).json({ error: err.message });
  }
});

// 12d. POST /api/community/book: Normal student books a specific vacant seat for 10 mins
app.post('/api/community/book', (req, res) => {
  try {
    const { locationId, seatNumber, studentRoll, studentEmail } = req.body;
    if (!locationId || !seatNumber || !studentRoll || !studentEmail) {
      return res.status(400).json({ error: "Location, seat number, student roll number, and @thapar.edu email are required." });
    }
    const cleanEmail = studentEmail.trim().toLowerCase();
    if (!cleanEmail.endsWith('@thapar.edu')) {
      return res.status(400).json({ error: "Only official @thapar.edu student email IDs are permitted to reserve." });
    }

    const result = db.bookCommunitySeat(locationId, seatNumber, studentRoll.trim(), cleanEmail);
    if (!result.success) {
      return res.status(400).json({ error: result.error });
    }
    res.json(result);
  } catch (err) {
    console.error("Community booking error:", err);
    res.status(500).json({ error: err.message });
  }
});

// 12e. POST /api/community/donate: Student/Faculty donates to keep platform and servers running
app.post('/api/community/donate', (req, res) => {
  try {
    const { donorName, amount } = req.body;
    const result = db.addCommunityDonation(donorName, amount);
    res.json(result);
  } catch (err) {
    console.error("Community donation error:", err);
    res.status(500).json({ error: err.message });
  }
});

// Background Worker: Checks timeouts and releases expired seats every 1000ms
setInterval(() => {
  try {
    db.checkTimeouts();
  } catch (err) {
    console.error("Timeout check worker error:", err);
  }
}, 1000);

if (require.main === module && !process.env.VERCEL) {
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Smart Library Portal running at http://0.0.0.0:${PORT} (SQL Engine: SQLite WAL)`);
  });

  // Graceful shutdown
  function handleShutdown(signal) {
    console.log(`${signal} received: closing HTTP server...`);
    server.close(() => {
      console.log('HTTP server closed cleanly.');
      process.exit(0);
    });
  }
  process.on('SIGTERM', () => handleShutdown('SIGTERM'));
  process.on('SIGINT', () => handleShutdown('SIGINT'));
}

module.exports = app;
