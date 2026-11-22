# 3LINES Code Typing Trainer

**تتعلّم البرمجة لما تكتب مشاريع حقيقية حرف حرف، داخل واجهة تشبه VS Code، ومع كل سطر شرح بالعربي.**

A VS Code–style trainer that teaches programming by typing real projects character by character, with an Arabic explanation on every line. It runs the project live while you type.

![Node.js](https://img.shields.io/badge/Node.js-26.13-339933?logo=node.js&logoColor=white)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-node%3Asqlite-003B57?logo=sqlite&logoColor=white)
![Tests](https://img.shields.io/badge/tests-276%20passing-2ea44f)
![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS-lightgrey)

---

## المحتوى

| المشروع | وش هو |
|---|---|
| **المدرّب** (`three-lines-trainer.html`) | يعرض الكود ويحدد الحرف الجاي، ومعه شرحه والزر والإصبع. التحرير والتراجع والتحديد مثل VS Code. ويشغّل المشروع وأنت تكتبه |
| **Task Board** | تمرين أول: ملف HTML واحد |
| **Service Desk** | تمرين ثاني: ثلاثة ملفات |
| **Parts Desk** | المشروع الرئيسي: نظام قطع غيار ومخزون للطيران، 1,870 سطر في 27 مرحلة و7 ملفات |

### Parts Desk
- **التقنيات:** Node.js و Express 5 و SQLite (`node:sqlite`) و REST API. والواجهة بالإنجليزي والعربي (RTL).
- **الأدوار والمحطات:** فني ومشرف وأمين مستودع ومدير، ولكل محطة صلاحياتها (RUH وJED وDMM).
- **سير العمل:** طلب ثم اعتماد يحجز الكمية، ثم صرف بقاعدة الأقرب انتهاءً (FEFO) داخل معاملة قاعدة بيانات.
- **تتبع الدفعات:** الشهادات، والصلاحية، والحجز للفحص، والنقل بين المحطات، والجرد، وأي طائرة استلمت أي دفعة.
- **المشتريات والتقارير:** توصيات إعادة الطلب، وأوامر الشراء، والاستلام الجزئي، والالتزام بالمهل، والتزام الموردين.
- **مزايا المنتج:** أرقام القطع البديلة، والقطع المشتبه فيها، والقطع الدوّارة والإصلاح، والاستيراد من Excel أو CSV، ومكتب الصيانة والجاهزية (Sustainment Desk).
- **الأمان:** scrypt لكلمات المرور، وجلسات ببصمة SHA-256، وقفل بعد المحاولات الخاطئة، و CSP، وسجل تدقيق، وحماية من حقن SQL ومعادلات CSV.

---

## التشغيل

**المتطلبات:** Node.js 22.13 أو أحدث (مجرّب على 26.13)، و Google Chrome.

| الجهاز | الطريقة |
|---|---|
| **Mac** | دبل كلك على `start-trainer.command` |
| **Windows** | دبل كلك على `start-trainer.cmd` |

الملف يشغّل الخادم المساعد (`trainer-runner.js`) على المنفذ 5050، ويفتح المدرّب في Chrome. ولما تقفل نافذة الخادم، يوقف.

**شغلك محفوظ:** الملفات اللي تكتبها تنحفظ في `workspace/parts-desk`. لو فتحت المدرّب في متصفح جديد أو على جهاز ثاني، يكمّل من هالملفات. والخادم المساعد ما يمسحها لصفحة ما شافتها.

### نسخة التشغيل الكاملة من Parts Desk
في `release/parts-desk`، وطريقة تشغيلها في [README حقها](release/parts-desk/README.md):

```bash
cd release/parts-desk && npm ci --omit=dev
```

```bash
cp .env.example .env
```

عدّل `ADMIN_PASSWORD` في `.env` (12 حرف أو أكثر)، وبعدها:

```bash
node --env-file=.env server.js
```

---

## هيكل المستودع

```text
three-lines-trainer.html   المدرّب نفسه (ملف مبني، لا تعدّله بيدك)
trainer-runner.js          الخادم المساعد: يحفظ ملفاتك ويشغّل مشروعك
start-trainer.command      التشغيل على Mac
start-trainer.cmd          التشغيل على Windows
build-source/              مصادر البناء: القوالب والدروس والاختبارات
  product/                 مزايا المنتج اللي تنضاف لنسخة release فقط
release/parts-desk/        نسخة التشغيل الكاملة من Parts Desk، مع اختباراتها
workspace/parts-desk/      الملفات اللي كتبتها في المدرّب
assets/                    الشعار وملف الترجمة
technical-report/          التقرير التقني (صفحة HTML)
docs/                      تحليل الشركة
```

### إعادة البناء بعد أي تعديل

```bash
node build-source/assemble.js .
```

يبني المدرّب و `parts-project.json` ونسخة `release/parts-desk`. تعديل الدروس يكون في `build-source/parts*.src` و `.ops`، وتعديل الواجهة في `build-source/tpl.html`.

---

## الاختبارات

| الاختبار | الأمر | آخر نتيجة |
|---|---|---|
| التشغيل والأمان | `node release/parts-desk/tests/production.test.js` | 72 ✅ |
| مزايا المنتج | `node release/parts-desk/tests/features.test.js` | 124 ✅ |
| الصيانة والجاهزية | `node release/parts-desk/tests/maintenance.test.js` | 80 ✅ |
| حماية الشغل المكتوب (في Chrome، على نسخة من المشروع) | `node build-source/resume.test.js . <مسار Chrome>` | 12 ✅ |

وفيه اختبارات Chrome لكل زر، واختبارات لكل مرحلة من الدروس، في `build-source/` و `release/parts-desk/tests/`. التفاصيل في [PROGRESS.md](PROGRESS.md).

---

## مشاريع ذات صلة

- **[three-lines-ai-hq](https://github.com/yazeedmm55060-sudo/three-lines-ai-hq):** نظام شركة فيه وكلاء ذكاء اصطناعي لكل قسم. مستودع مستقل.

## ملاحظات

- كل البيانات التجريبية وهمية.
- هذا المستودع لمشروع واحد. أي مشروع جديد يتسوّى في مستودع لحاله، وحارس `.githooks/pre-commit` يمنع إضافة مجلدات رئيسية جديدة. فعّله على أي نسخة جديدة بهالأمر:

  ```bash
  git config core.hooksPath .githooks
  ```
