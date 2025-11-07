const express = require("express");
const fs = require("fs");
const path = require("path");
const os = require("os");
const multer = require("multer");
const PDFDocument = require("pdfkit");
const QRCode = require("qrcode");
const cors = require("cors");
const sqlite3 = require("sqlite3").verbose();

const app = express();
const PORT = 3000; // ✅ تصحيح المنفذ

// 🗂️ إعداد المجلدات
const desktopPath = path.join(os.homedir(), "Desktop");
const baseUploads = path.join(desktopPath, "registrations_uploads");
if (!fs.existsSync(baseUploads)) fs.mkdirSync(baseUploads, { recursive: true });

// ⚙️ قاعدة البيانات
const dbPath = path.join(__dirname, "registrations.db");
const db = new sqlite3.Database(dbPath);
db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS registrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fullname TEXT,
      email TEXT,
      phone TEXT,
      team TEXT,
      level TEXT,
      diploma_text TEXT,
      notes TEXT,
      timestamp TEXT,
      folder TEXT
    )
  `);
});

// 🔧 إعداد Express
app.use(cors());
app.use(express.json());
app.use(express.static(__dirname));
app.use("/uploads", express.static(baseUploads));

// 📁 إعداد رفع الملفات
const upload = multer({
  dest: path.join(__dirname, "tmp_uploads"),
  limits: { fileSize: 20 * 1024 * 1024 }
});
const cpUpload = upload.fields([
  { name: "photo", maxCount: 1 },
  { name: "id_card", maxCount: 1 },
  { name: "birth_cert", maxCount: 1 },
  { name: "school_cert", maxCount: 1 },
  { name: "diploma", maxCount: 1 },
]);

// 🔍 التحقق من البيانات
function safeFileName(name) { return name.replace(/[^a-z0-9\u0600-\u06FF _-]/gi, "_"); }
function isValidEmail(email) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email); }
function isValidPhone(phone) { return /^\+?\d{6,20}$/.test(phone); }

// 📨 استلام النموذج
app.post("/submit", cpUpload, async (req, res) => {
  try {
    const body = req.body;
    const files = req.files || {};
    if (!body.fullname || !body.email || !body.phone)
      return res.status(400).json({ message: "الاسم، البريد والهاتف مطلوب" });
    if (!isValidEmail(body.email))
      return res.status(400).json({ message: "البريد غير صالح" });
    if (!isValidPhone(body.phone))
      return res.status(400).json({ message: "رقم الهاتف غير صالح" });

    const safeName = safeFileName(body.fullname.trim());
    const userDir = path.join(baseUploads, safeName + "_" + Date.now());
    fs.mkdirSync(userDir, { recursive: true });

    const savedFiles = {};
    for (const field of ["photo", "id_card", "birth_cert", "school_cert", "diploma"]) {
      if (files[field] && files[field][0]) {
        const f = files[field][0];
        const ext = path.extname(f.originalname) || "";
        const destPath = path.join(userDir, field + ext);
        fs.renameSync(f.path, destPath);
        savedFiles[field] = destPath;
      }
    }

    const dataRecord = {
      fullname: body.fullname,
      email: body.email,
      phone: body.phone,
      team: body.team || "",
      level: body.level || "",
      diploma_text: body.diploma_text || "",
      notes: body.notes || "",
      timestamp: new Date().toLocaleString("ar-DZ"),
      files: Object.keys(savedFiles).reduce((acc, k) => {
        acc[k] = path.basename(savedFiles[k]);
        return acc;
      }, {})
    };

    // 🗃️ حفظ في قاعدة البيانات
    db.run(`
      INSERT INTO registrations (fullname,email,phone,team,level,diploma_text,notes,timestamp,folder)
      VALUES (?,?,?,?,?,?,?,?,?)
    `, [
      dataRecord.fullname,
      dataRecord.email,
      dataRecord.phone,
      dataRecord.team,
      dataRecord.level,
      dataRecord.diploma_text,
      dataRecord.notes,
      dataRecord.timestamp,
      path.basename(userDir)
    ]);

    // إنشاء ملف PDF
    const pdfPath = path.join(userDir, "profile.pdf");
    await generatePdfProfile(pdfPath, dataRecord, savedFiles);

    return res.json({ message: "تم التسجيل بنجاح", pdf: "/uploads/" + path.basename(userDir) + "/profile.pdf" });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: "حدث خطأ في الخادم" });
  }
});

// 🧾 إنشاء PDF
async function generatePdfProfile(pdfPath, data, savedFiles) {
  return new Promise(async (resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: "A4", margin: 40 });
      const stream = fs.createWriteStream(pdfPath);
      doc.pipe(stream);

      const accent = "#0077b6";
      const dark = "#023047";

      doc.fontSize(18).fillColor(accent).text("جمعية البرمجة والذكاء الاصطناعي – أورلال", { align: "center" });
      doc.moveDown(0.5);
      doc.strokeColor(accent).lineWidth(2).moveTo(60, doc.y).lineTo(535, doc.y).stroke();
      doc.moveDown(1);

      const startY = doc.y, leftX = 60, rightX = 360;
      if (savedFiles.photo && fs.existsSync(savedFiles.photo)) {
        try { doc.image(savedFiles.photo, rightX, startY, { width: 150, height: 180, fit: [150, 180] }); } catch { }
      }

      doc.fontSize(12).fillColor(dark);
      doc.text(`الاسم الكامل: ${data.fullname}`, leftX, startY);
      doc.moveDown(0.3);
      doc.text(`البريد الإلكتروني: ${data.email}`);
      doc.moveDown(0.3);
      doc.text(`الهاتف: ${data.phone}`);
      doc.moveDown(0.3);
      doc.text(`الفريق: ${data.team || "-"}`);
      doc.moveDown(0.3);
      doc.text(`المستوى الدراسي: ${data.level || "-"}`);
      doc.moveDown(0.3);
      doc.text(`الدبلوم: ${data.diploma_text || "-"}`);
      doc.moveDown(0.3);
      doc.text(`الملاحظات: ${data.notes || "-"}`);
      doc.moveDown(0.6);
      doc.text(`تاريخ التسجيل: ${data.timestamp}`);
      doc.moveDown(1);
      doc.fontSize(11).fillColor("#023047").text("الوثائق المرفوعة:", leftX);
      for (const key of Object.keys(data.files || {})) { doc.text(`- ${key}: ${data.files[key]}`); }

      const qrText = `${data.fullname} | ${data.timestamp}`;
      const qrDataUrl = await QRCode.toDataURL(qrText);
      const qrBase64 = qrDataUrl.replace(/^data:image\/png;base64,/, "");
      const qrBuffer = Buffer.from(qrBase64, "base64");
      doc.image(qrBuffer, leftX, doc.y, { width: 90 });
      doc.moveDown(6);
      doc.text("التوقيع: ____________________", leftX);
      doc.end();

      stream.on("finish", () => resolve());
      stream.on("error", (e) => reject(e));
    } catch (e) { reject(e); }
  });
}

// 📋 عرض البيانات للإدارة
app.get("/admin/data", (req, res) => {
  db.all("SELECT * FROM registrations ORDER BY id DESC", [], (err, rows) => {
    if (err) return res.status(500).json({ message: "خطأ في قراءة قاعدة البيانات" });
    const list = rows.map(r => ({
      fullname: r.fullname,
      email: r.email,
      phone: r.phone,
      timestamp: r.timestamp,
      pdf: `/uploads/${r.folder}/profile.pdf`
    }));
    res.json(list);
  });
});

// 🚀 تشغيل السيرفر
app.listen(PORT, () => console.log(`🚀 الخادم يعمل على http://localhost:${PORT}`));
