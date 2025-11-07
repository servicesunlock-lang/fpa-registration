// 🚀 server.js – النسخة النهائية مع شعار الجمعية "مبرمجو المستقبل"
const express = require("express");
const fs = require("fs");
const path = require("path");
const os = require("os");
const multer = require("multer");
const cors = require("cors");
const sqlite3 = require("sqlite3").verbose();
const PdfPrinter = require("pdfmake");

const app = express();
const PORT = process.env.PORT || 3000;

// 📂 مجلد التسجيلات على سطح المكتب
const desktopPath = path.join(os.homedir(), "Desktop");
const baseUploads = path.join(desktopPath, "registrations_uploads");
if (!fs.existsSync(baseUploads)) fs.mkdirSync(baseUploads, { recursive: true });

// 📋 قاعدة البيانات
const dbPath = path.join(__dirname, "registrations.db");
const db = new sqlite3.Database(dbPath);
db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS registrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fullname TEXT,
    email TEXT,
    phone TEXT,
    team TEXT,
    level TEXT,
    diploma_text TEXT,
    notes TEXT,
    timestamp TEXT,
    pdf_path TEXT
  )`);
});

app.use(cors());
app.use(express.json());
app.use(express.static(__dirname));
app.use("/uploads", express.static(baseUploads));

// 📤 إعداد رفع الملفات
const upload = multer({
  dest: path.join(__dirname, "tmp_uploads"),
  limits: { fileSize: 50 * 1024 * 1024 },
});
const cpUpload = upload.fields([
  { name: "photo", maxCount: 1 },
  { name: "id_card", maxCount: 1 },
  { name: "birth_cert", maxCount: 1 },
  { name: "school_cert", maxCount: 1 },
  { name: "diploma", maxCount: 1 },
]);

// 🧩 دوال مساعدة
function safeFileName(name) {
  return name.replace(/[^a-z0-9\u0600-\u06FF _-]/gi, "_");
}
function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
function isValidPhone(phone) {
  return /^\+?\d{6,20}$/.test(phone);
}

// 📨 استقبال البيانات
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

    // ✅ فحص الملفات الإلزامية
    const requiredFiles = ["photo", "id_card", "birth_cert", "school_cert", "diploma"];
    const missing = requiredFiles.filter(f => !files[f] || files[f].length === 0);
    if (missing.length > 0) {
      return res.status(400).json({
        success: false,
        message: `الرجاء تحميل جميع الملفات المطلوبة: ${missing.join(", ")}`
      });
    }

    const safeName = safeFileName(body.fullname.trim());
    const userDir = path.join(baseUploads, safeName + "_" + Date.now());
    fs.mkdirSync(userDir, { recursive: true });

    const savedFiles = {};
    for (const field of requiredFiles) {
      const f = files[field][0];
      const ext = path.extname(f.originalname) || "";
      const destPath = path.join(userDir, field + ext);
      fs.renameSync(f.path, destPath);
      savedFiles[field] = destPath;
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
    };

    const pdfPath = path.join(userDir, "profile.pdf");
    await generatePdfProfile(pdfPath, dataRecord, savedFiles);

    db.run(
      `INSERT INTO registrations 
       (fullname, email, phone, team, level, diploma_text, notes, timestamp, pdf_path)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [
        dataRecord.fullname,
        dataRecord.email,
        dataRecord.phone,
        dataRecord.team,
        dataRecord.level,
        dataRecord.diploma_text,
        dataRecord.notes,
        dataRecord.timestamp,
        pdfPath,
      ]
    );

    return res.json({
      success: true,
      message: "تم التسجيل بنجاح 🎉",
      pdf: "/uploads/" + path.basename(userDir) + "/profile.pdf",
    });
  } catch (err) {
    console.error("❌ خطأ أثناء المعالجة:", err);
    return res.status(500).json({
      success: false,
      message: "حدث خطأ في الخادم أثناء معالجة البيانات",
      error: err.message,
    });
  }
});

// 🧾 توليد PDF مع الشعار والتصميم الاحترافي
async function generatePdfProfile(pdfPath, data, savedFiles) {
  return new Promise((resolve, reject) => {
    try {
      const fontPath = path.join(__dirname, "fonts", "Amiri-Regular.ttf");
      const logoPath = path.join(__dirname, "images", "logo.png");
      console.log("🖼️ هل الشعار موجود فعلاً؟", fs.existsSync(logoPath));


      if (!fs.existsSync(fontPath)) throw new Error("❌ ملف الخط غير موجود.");
      if (!fs.existsSync(logoPath)) console.warn("⚠️ لم يتم العثور على الشعار، سيتم تجاهله.");

      const fonts = {
        Amiri: {
          normal: fontPath,
          bold: fontPath,
          italics: fontPath,
          bolditalics: fontPath,
        },
      };
      const printer = new PdfPrinter(fonts);

      const documentsList = Object.keys(savedFiles).map(key => {
        const labelMap = {
          photo: "Photo personnelle / الصورة الشخصية",
          id_card: "Carte d'identité / بطاقة الهوية",
          birth_cert: "Acte de naissance / شهادة الميلاد",
          school_cert: "Certificat scolaire / شهادة مدرسية",
          diploma: "Diplôme / الشهادة"
        };
        return `${labelMap[key]} : ${path.basename(savedFiles[key])}`;
      });

      const docDefinition = {
        content: [
          logoPath && fs.existsSync(logoPath)
            ? {
                image: logoPath,
                width: 100,
                alignment: "center",
                margin: [0, 0, 0, 10],
              }
            : {},
          { text: "جمعية مبرمجو المستقبل", style: "titleArabic", alignment: "center" },
          { text: "Future Programmers Association", style: "titleFrench", alignment: "center" },
          { text: " ", margin: [0, 15] },
          { text: "Fiche d'inscription / استمارة التسجيل", style: "header", alignment: "center" },
          { text: " ", margin: [0, 10] },
          {
            columns: [
              {
                width: "*",
                stack: [
                  { text: `Nom complet : ${data.fullname}` },
                  { text: `Email : ${data.email}` },
                  { text: `Téléphone : ${data.phone}` },
                  { text: `Équipe : ${data.team}` },
                  { text: `Niveau : ${data.level}` },
                  { text: `Diplôme : ${data.diploma_text}` },
                  { text: `Remarques : ${data.notes}` },
                  { text: `Date : ${data.timestamp}` },
                ],
              },
              savedFiles.photo && fs.existsSync(savedFiles.photo)
                ? {
                    width: 100,
                    image: savedFiles.photo,
                    fit: [100, 120],
                    alignment: "right",
                  }
                : {},
            ],
          },
          { text: " ", margin: [0, 15] },
          { text: "Documents joints / الوثائق المرفقة", style: "subheader" },
          {
            ul: documentsList,
            margin: [10, 2],
          },
          { text: " ", margin: [0, 25] },
          { text: "Signature : ____________________", alignment: "left" },
        ],
        defaultStyle: {
          font: "Amiri",
          fontSize: 12,
          alignment: "right",
        },
        styles: {
          titleArabic: { fontSize: 18, bold: true, color: "#0096c7" },
          titleFrench: { fontSize: 14, italics: true, color: "#0077b6" },
          header: { fontSize: 16, bold: true, color: "#03045e" },
          subheader: { fontSize: 14, bold: true, color: "#023047" },
        },
        pageMargins: [40, 60, 40, 60],
      };

      const pdfDoc = printer.createPdfKitDocument(docDefinition);
      const stream = fs.createWriteStream(pdfPath);

      pdfDoc.pipe(stream);
      pdfDoc.end();

      stream.on("finish", () => {
        console.log("✅ تم إنشاء ملف PDF بنجاح:", pdfPath);
        resolve();
      });
      stream.on("error", reject);
    } catch (e) {
      reject(e);
    }
  });
}

// 🚀 تشغيل الخادم
app.listen(PORT, () =>
  console.log("✅ الخادم يعمل على http://localhost:" + PORT)
);
