// 📁 server.js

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
const PORT = process.env.PORT || 3000;

const desktopPath = path.join(os.homedir(), "Desktop");
const baseUploads = path.join(desktopPath, "registrations_uploads");
if (!fs.existsSync(baseUploads)) fs.mkdirSync(baseUploads, { recursive: true });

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

const upload = multer({
  dest: path.join(__dirname, "tmp_uploads"),
  limits: { fileSize: 20 * 1024 * 1024 },
});

function safeFileName(name) {
  return name.replace(/[^a-z0-9\u0600-\u06FF _-]/gi, "_");
}
function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
function isValidPhone(phone) {
  return /^\+?\d{6,20}$/.test(phone);
}

const cpUpload = upload.fields([
  { name: "photo", maxCount: 1 },
  { name: "id_card", maxCount: 1 },
  { name: "birth_cert", maxCount: 1 },
  { name: "school_cert", maxCount: 1 },
  { name: "diploma", maxCount: 1 },
]);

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
      message: "تم التسجيل بنجاح",
      pdf: "/uploads/" + path.basename(userDir) + "/profile.pdf",
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: "حدث خطأ في الخادم" });
  }
});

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
        try {
          doc.image(savedFiles.photo, rightX, startY, { width: 150, height: 180, fit: [150, 180] });
        } catch {}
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
      doc.fontSize(11).fillColor(dark).text("الوثائق المرفوعة:", leftX);
      for (const key of Object.keys(savedFiles || {})) {
        doc.text(`- ${key}: ${path.basename(savedFiles[key])}`);
      }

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
    } catch (e) {
      reject(e);
    }
  });
}

app.listen(PORT, () => console.log(`🚀 الخادم يعمل على http://localhost:${PORT}`));


// 📁 index.html
/*
<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>نموذج التسجيل - جمعية البرمجة والذكاء الاصطناعي</title>
<style>
body{
  font-family:"Segoe UI",Tahoma;
  background:url('https://images.unsplash.com/photo-1581092795368-5c3c0d6f49c7?auto=format&fit=crop&w=1600&q=80') no-repeat center center fixed;
  background-size:cover;
  color:#fff;
  display:flex;
  justify-content:center;
  padding:40px;
}
body::before{
  content:"";
  position:fixed;top:0;left:0;right:0;bottom:0;
  background:rgba(0,0,0,0.6);z-index:0;
}
.card{
  position:relative;z-index:1;
  background:rgba(255,255,255,0.08);
  padding:20px;
  border-radius:12px;
  width:720px;
}
h2{color:#00b4d8;text-align:center;}
label{display:block;margin-top:10px;}
input,select,textarea{width:100%;padding:8px;margin-top:6px;border-radius:6px;border:none;background:rgba(255,255,255,0.08);color:#fff;}
.files input{width:100%;background:transparent;padding:6px 0;}
button{background:#00b4d8;color:#fff;border:none;padding:12px 16px;border-radius:8px;margin-top:12px;width:100%;cursor:pointer;}
.msg{margin-top:12px;text-align:center;}
</style>
</head>
<body>
<div class="card">
<h2>📝 نموذج التسجيل - جمعية البرمجة والذكاء الاصطناعي – أورلال</h2>
<form id="regForm">
<label>الاسم الكامل</label><input name="fullname" required>
<label>البريد الإلكتروني</label><input name="email" type="email" required>
<label>رقم الهاتف</label><input name="phone" required placeholder="+213...">
<label>الفريق</label>
<select name="team">
<option value="">— اختر —</option>
<option value="system">فريق السيستام</option>
<option value="media">فريق الميديا</option>
<option value="logistics">فريق اللوجستيك</option>
</select>
<label>المستوى الدراسي</label><input name="level" placeholder="مثال: ليسانس/ماجستير/ثانوي">
<label>الدبلوم (إن وجد)</label><input name="diploma_text" placeholder="اسم الدبلوم أو المؤسسة">
<label>ملاحظات</label><textarea name="notes" rows="3"></textarea>
<div class="files">
<label>الصورة الشخصية</label><input type="file" name="photo" accept="image/*" required>
<label>بطاقة الإقامة</label><input type="file" name="id_card" accept="image/*,application/pdf">
<label>شهادة الميلاد</label><input type="file" name="birth_cert" accept="image/*,application/pdf">
<label>شهادة مدرسية</label><input type="file" name="school_cert" accept="image/*,application/pdf">
<label>الدبلوم</label><input type="file" name="diploma" accept="image/*,application/pdf">
</div>
<button type="submit">إرسال التسجيل وإنشاء PDF</button>
<div class="msg" id="msg"></div>
</form>
</div>
<script>
document.getElementById("regForm").addEventListener("submit", async (e)=>{
e.preventDefault();
const msg=document.getElementById("msg"); msg.textContent="";
const form=e.target;
const fd=new FormData(form);
try{
const res=await fetch("/submit",{method:"POST",body:fd});
const data=await res.json();
if(!res.ok) throw new Error(data.message||"خطأ");
window.open(data.pdf,"_blank");
form.reset();
}catch(err){console.error(err); msg.textContent="حدث خطأ: "+(err.message||"غير معروف");}
});
</script>
</body>
</html>
*/
