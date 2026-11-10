// English / Arabic interface. The page is written in English; this file swaps visible text.
(() => {
  const AR = {
    ...(window.PD_AR_EXTRA || {}),
    'Training environment. All records are fictional.': 'بيئة تدريب. جميع السجلات وهمية.',
    '3LINES': 'المسارات الثلاثية الدفاعية', 'Parts Desk': 'مكتب القطع',
    'Sign in': 'تسجيل الدخول', 'Sign out': 'تسجيل الخروج', 'Username': 'اسم المستخدم', 'Password': 'كلمة المرور',
    'Set a new password': 'تعيين كلمة مرور جديدة', 'Current password': 'كلمة المرور الحالية', 'New password, 12 or more characters': 'كلمة مرور جديدة، 12 حرفًا أو أكثر', 'Save password': 'حفظ كلمة المرور',
    'Open': 'مفتوحة', 'AOG': 'طائرة متوقفة', 'Overdue': 'متأخرة', 'Issued': 'مصروفة', 'Low stock': 'مخزون منخفض', 'Expiring 90d': 'تنتهي خلال 90 يومًا', 'To reorder': 'تحتاج شراء', 'Stock value SAR': 'قيمة المخزون بالريال',
    'Requests': 'الطلبات', 'Inventory': 'المخزون', 'Lots and trace': 'الدفعات والتتبع', 'Purchasing': 'المشتريات', 'Reports': 'التقارير', 'Admin': 'الإدارة',
    'New request': 'طلب جديد', 'Routine': 'عادي', 'Urgent': 'عاجل', 'Work order': 'أمر العمل', 'Aircraft': 'الطائرة', 'Reason for the request': 'سبب الطلب', 'Submit request': 'إرسال الطلب',
    'Search part, work order or aircraft': 'ابحث بالقطعة أو أمر العمل أو الطائرة', 'All statuses': 'كل الحالات', 'Submitted': 'مقدم', 'Approved': 'معتمد', 'Rejected': 'مرفوض', 'All priorities': 'كل الأولويات', 'Export CSV': 'تصدير CSV',
    'Showing the first 300 requests. Use the filters to narrow the list.': 'تُعرض أول 300 طلب. استخدم الفلاتر لتضييق القائمة.',
    'ID': 'الرقم', 'Part': 'القطعة', 'Qty': 'الكمية', 'Priority': 'الأولوية', 'Due': 'الموعد', 'Status': 'الحالة', 'Requested by': 'مقدم الطلب', 'Closed': 'مغلق', 'Available': 'متاحة',
    'Approve': 'اعتماد', 'Issue': 'صرف', 'Reject': 'رفض', 'History': 'السجل',
    'Part number': 'رقم القطعة', 'Description': 'الوصف', 'ATA': 'ATA', 'Condition': 'الحالة الفنية', 'On hand': 'الموجود', 'Reserved': 'المحجوز', 'On order': 'قيد الشراء', 'Min': 'الحد الأدنى', 'Unit SAR': 'السعر بالريال', 'Next expiry': 'أقرب انتهاء', 'Supplier': 'المورد',
    'New': 'جديدة', 'Overhauled': 'معاد تأهيلها', 'Serviceable': 'صالحة للخدمة',
    'Lots': 'الدفعات', 'Search part or lot number': 'ابحث بالقطعة أو رقم الدفعة', 'Trace a lot number': 'تتبع رقم دفعة', 'Trace': 'تتبع', 'Lot': 'الدفعة', 'Station': 'المحطة', 'Bin': 'الرف', 'Certificate': 'الشهادة', 'Expiry': 'الانتهاء', 'Expired': 'منتهية', 'Quarantine': 'محجوزة للفحص', 'Transfer': 'نقل', 'Hold': 'حجز', 'Count': 'جرد', 'Release': 'فك الحجز',
    'Reorder recommendations': 'توصيات إعادة الطلب', 'Reorder point': 'نقطة إعادة الطلب', 'Suggested': 'المقترح', 'Cost SAR': 'التكلفة بالريال', 'Create PO': 'إنشاء أمر شراء', 'Purchase orders': 'أوامر الشراء', 'PO': 'أمر الشراء', 'Ordered': 'المطلوب', 'Received': 'المستلم', 'Expected': 'المتوقع', 'Receive': 'استلام',
    'Quantity': 'الكمية', 'Lot number': 'رقم الدفعة', 'Certificate number': 'رقم الشهادة', 'Shelf life days (optional)': 'أيام الصلاحية (اختياري)', 'Confirm receipt': 'تأكيد الاستلام',
    'SLA, last 90 days': 'الالتزام بالمهل، آخر 90 يومًا', 'Within SLA': 'ضمن المهلة', 'Average hours': 'متوسط الساعات', 'Open work by station': 'الأعمال المفتوحة لكل محطة', 'Open requests': 'الطلبات المفتوحة', 'Supplier on-time delivery': 'التزام الموردين بالمواعيد', 'Closed orders': 'الأوامر المغلقة', 'On time': 'في الموعد', 'Top parts by consumption value': 'أعلى القطع حسب قيمة الاستهلاك', 'Used': 'المستهلك', 'Value SAR': 'القيمة بالريال',
    'Users': 'المستخدمون', 'Full name': 'الاسم الكامل', 'Temporary password': 'كلمة مرور مؤقتة', 'Add user': 'إضافة مستخدم', 'Name': 'الاسم', 'Role': 'الدور', 'Active': 'مفعل', 'Disabled': 'موقوف', 'Disable': 'إيقاف', 'Enable': 'تفعيل', 'Reset password': 'إعادة تعيين كلمة المرور',
    'technician': 'فني', 'supervisor': 'مشرف', 'storekeeper': 'أمين مستودع', 'admin': 'مدير نظام',
    'New part': 'قطعة جديدة', 'Unit': 'الوحدة', 'Minimum': 'الحد الأدنى', 'Unit cost SAR': 'تكلفة الوحدة بالريال', 'Lead days': 'أيام التوريد', 'Add part': 'إضافة قطعة', 'Opening stock': 'الأرصدة الافتتاحية', 'Add stock': 'إضافة رصيد', 'Backup': 'النسخ الاحتياطي', 'Create backup now': 'إنشاء نسخة الآن', 'Audit trail': 'سجل التدقيق', 'Time': 'الوقت', 'User': 'المستخدم', 'Action': 'الإجراء', 'Address': 'العنوان',
    'Task Board': 'لوحة المهام', 'Service Desk': 'مكتب الخدمات', '3Lines Parts Desk': 'المسارات الثلاثية الدفاعية - مكتب القطع', '0 tasks': '0 مهام',
    'Write a task': 'اكتب مهمة', 'Low': 'منخفضة', 'High': 'عالية', 'Add task': 'إضافة مهمة', 'To do': 'للتنفيذ', 'Doing': 'قيد التنفيذ', 'Done': 'منتهية', 'Back': 'رجوع', 'Next': 'التالي', 'Delete': 'حذف',
    'Describe the request': 'صف الطلب', 'IT': 'تقنية المعلومات', 'HR': 'الموارد البشرية', 'Finance': 'المالية', 'Operations': 'العمليات', 'Normal': 'عادية', 'Open request': 'فتح طلب', 'Search requests': 'ابحث في الطلبات', 'Request': 'الطلب', 'Team': 'الفريق', 'Level': 'الأهمية', 'Resolved': 'منتهية', 'In progress': 'قيد التنفيذ', 'Start': 'بدء', 'Resolve': 'إنهاء', 'low': 'منخفضة', 'normal': 'عادية', 'urgent': 'عاجلة', 'high': 'عالية',
    'Prepare weekly AOG parts summary': 'إعداد ملخص أسبوعي لقطع الطائرات المتوقفة', 'Review overdue supplier deliveries': 'مراجعة توريدات الموردين المتأخرة', 'Update shelf-life report for Riyadh store': 'تحديث تقرير الصلاحية لمستودع الرياض', 'Reconcile cycle count differences': 'تسوية فروقات الجرد', 'Collect certificates for new lot receipts': 'جمع شهادات الدفعات الجديدة', 'Schedule training for new storekeeper': 'جدولة تدريب أمين مستودع جديد', 'Send October maintenance KPI report': 'إرسال تقرير مؤشرات الصيانة لشهر أكتوبر', 'Archive closed purchase orders': 'أرشفة أوامر الشراء المغلقة',
    'Laptop will not start in planning office': 'جهاز مكتب التخطيط لا يعمل', 'Correct October overtime on payroll': 'تصحيح العمل الإضافي لشهر أكتوبر', 'Access badge for new maintenance planner': 'بطاقة دخول لمخطط صيانة جديد', 'Replace meeting room display': 'استبدال شاشة غرفة الاجتماعات', 'VPN access for Jeddah warehouse team': 'صلاحية VPN لفريق مستودع جدة', 'Approve travel advance for Dammam audit': 'اعتماد سلفة سفر لتدقيق الدمام', 'Renew forklift operator certificates': 'تجديد شهادات مشغلي الرافعات', 'Repair air conditioning in Hangar 2 store': 'إصلاح تكييف مستودع الحظيرة 2', 'Restore shared drive folder for Quality': 'استعادة مجلد الجودة في المشاركة',
    'Show password': 'إظهار كلمة المرور',
    'Language': 'اللغة', 'Priority filter': 'فلتر الأولوية', 'Sections': 'الأقسام',
    'Please sign in': 'الرجاء تسجيل الدخول', 'Wrong username or password': 'اسم المستخدم أو كلمة المرور غير صحيحة', 'Username and password are required': 'اسم المستخدم وكلمة المرور مطلوبان', 'Too many attempts. Try again in a few minutes.': 'محاولات كثيرة. حاول بعد بضع دقائق.', 'Too many attempts. Try again in a minute.': 'محاولات كثيرة. حاول بعد دقيقة.',
    'Change your password first': 'غيّر كلمة المرور أولًا', 'Not allowed for your role': 'غير مسموح لدورك', 'Current password is wrong': 'كلمة المرور الحالية غير صحيحة', 'New password needs 12 characters and must be different': 'كلمة المرور الجديدة يجب أن تكون 12 حرفًا ومختلفة',
    'Check the part, quantity, priority, work order, aircraft and reason': 'راجع القطعة والكمية والأولوية وأمر العمل والطائرة والسبب', 'Part not found': 'القطعة غير موجودة', 'Request not found': 'الطلب غير موجود', 'This request is already closed': 'هذا الطلب مغلق', 'You cannot process your own request': 'لا يمكنك معالجة طلبك', 'Only submitted requests can be rejected': 'يمكن رفض الطلبات المقدمة فقط', 'A reason is required': 'السبب مطلوب',
    'Requests must come from a station account': 'يجب أن يصدر الطلب من حساب محطة', 'Check the part and quantity': 'راجع القطعة والكمية', 'This purchase order is not open': 'أمر الشراء غير مفتوح', 'Quantity, lot, certificate, station and bin are required': 'الكمية والدفعة والشهادة والمحطة والرف مطلوبة', 'Check the shelf life days': 'راجع أيام الصلاحية', 'You can only receive at your station': 'يمكنك الاستلام في محطتك فقط',
    'Check the lot and reason': 'راجع الدفعة والسبب', 'Lot not found': 'الدفعة غير موجودة', 'Check the lot, quantity and destination': 'راجع الدفعة والكمية والوجهة', 'Only valid, available lots can be transferred': 'يمكن نقل الدفعات الصالحة والمتاحة فقط', 'That quantity is not free to move': 'هذه الكمية غير متاحة للنقل', 'Check the counted quantity': 'راجع الكمية المعدودة',
    'Export failed. Sign in again.': 'فشل التصدير. سجّل الدخول مرة أخرى.', 'Something went wrong': 'حدث خطأ', 'Invalid request': 'طلب غير صالح', 'Not found': 'غير موجود', 'User not found': 'المستخدم غير موجود', 'That username already exists': 'اسم المستخدم موجود', 'That part number already exists': 'رقم القطعة موجود', 'All part fields are required': 'كل حقول القطعة مطلوبة', 'You cannot change your own account': 'لا يمكنك تغيير حسابك', 'Check the user and a 12 character password': 'راجع المستخدم وكلمة مرور من 12 حرفًا', 'Check the username, name, role, station and a 12 character password': 'راجع الاسم والدور والمحطة وكلمة مرور من 12 حرفًا', 'Part, quantity, lot, certificate, station and bin are required': 'القطعة والكمية والدفعة والشهادة والمحطة والرف مطلوبة',
    'Password changed. Please sign in again.': 'تم تغيير كلمة المرور. سجّل الدخول مرة أخرى.',
  };
  const PATTERNS = [
    ...(window.PD_PATTERNS_EXTRA || []),
    [/^(\d+) of (\d+) done$/, '$1 من $2 منتهية'], [/^(\d+)h left$/, 'متبقي $1 ساعة'], [/^(\d+)h overdue$/, 'متأخر $1 ساعة'], [/^(\d+)d$/, '$1 يوم'],
    [/^Only (\d+) free at (\w+)\. Other stations - (.+)$/, 'المتاح $1 فقط في $2. المحطات الأخرى: $3'],
    [/^Not enough valid stock at (\w+)$/, 'لا يوجد مخزون صالح كافٍ في $1'], [/^Only a (\w+) can do this step$/, 'هذه الخطوة لدور آخر: $1'],
    [/^This request belongs to station (\w+)$/, 'هذا الطلب يتبع المحطة $1'], [/^This lot belongs to station (\w+)$/, 'هذه الدفعة تتبع المحطة $1'], [/^Only (\d+) remaining on this order$/, 'المتبقي $1 فقط في هذا الأمر'],
    [/^(.+): (\d+) issue records$/, '$1: $2 عملية صرف'], [/^Receive (\S+) - (\S+), remaining (\d+)$/, 'استلام $1 - $2، المتبقي $3'],
    [/^Backup created: (.+)$/, 'تم إنشاء النسخة: $1'], [/^Reason for rejecting (.+)$/, 'سبب رفض $1'], [/^Reason for holding (.+)$/, 'سبب حجز $1'],
    [/^Move (\S+) to which station\? (.+)$/, 'نقل $1 إلى أي محطة؟ $2'], [/^Quantity to move, up to (\d+)$/, 'الكمية المنقولة، بحد أقصى $1'],
    [/^Counted quantity for (\S+) \(system shows (\d+)\)$/, 'الكمية المعدودة للدفعة $1 (النظام يعرض $2)'], [/^Temporary password for (\S+) \(12 or more characters\)$/, 'كلمة مؤقتة للمستخدم $1 (12 حرفًا أو أكثر)'],
    [/^(.+) - (technician|supervisor|storekeeper|admin) - (\w+)$/, (m, a, b, c) => a + ' - ' + AR[b] + ' - ' + c],
    [/^(.+) \((-?\d+) free\)$/, '$1 (متاح $2)'],
  ];
  const original = new WeakMap(), attrs = new WeakMap(), ATTRS = ['placeholder', 'aria-label', 'title'];
  let lang = 'en', busy = false;
  try { lang = localStorage.getItem('parts-desk-lang') === 'ar' ? 'ar' : 'en'; } catch {}
  if (window.__previewLang === 'ar' || window.__previewLang === 'en') lang = window.__previewLang;
  const baseTitle = document.title;
  const toAr = text => {
    const t = text.trim();
    if (!t) return text;
    if (Object.hasOwn(AR, t)) return text.replace(t, () => AR[t]);
    for (const [re, to] of PATTERNS) if (re.test(t)) return text.replace(t, () => t.replace(re, to));
    return text;
  };
  const nodeText = n => {
    if (!original.has(n) || (n.nodeValue !== original.get(n).en && n.nodeValue !== original.get(n).ar)) original.set(n, { en: n.nodeValue, ar: toAr(n.nodeValue) });
    const value = lang === 'ar' ? original.get(n).ar : original.get(n).en;
    if (n.nodeValue !== value) n.nodeValue = value;
  };
  const skip = el => el && el.closest && el.closest('#lang, script, style');
  function apply(root) {
    busy = true;
    // Options without a value use their text as the value, so keep the English value before translating.
    if (root.querySelectorAll) root.querySelectorAll('option:not([value])').forEach(o => o.setAttribute('value', o.textContent));
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (!skip(n.parentElement)) nodeText(n);
    const els = root.querySelectorAll ? [root, ...root.querySelectorAll('*')] : [];
    for (const el of els) {
      if (!el.getAttribute) continue;
      for (const a of ATTRS) {
        if (!el.hasAttribute(a)) continue;
        const saved = attrs.get(el) || {};
        const cur = el.getAttribute(a);
        if (saved[a] === undefined || (cur !== saved[a] && cur !== toAr(saved[a]))) saved[a] = cur;
        attrs.set(el, saved);
        el.setAttribute(a, lang === 'ar' ? toAr(saved[a]) : saved[a]);
      }
    }
    // Only write when the value changes: re-setting dir or lang makes the browser re-check
    // every element on the page, and this runs for each new table row (minutes with thousands of rows).
    const title = lang === 'ar' && Object.hasOwn(AR, baseTitle) ? AR[baseTitle] : baseTitle;
    if (document.title !== title) document.title = title;
    if (document.documentElement.lang !== lang) document.documentElement.lang = lang;
    const dir = lang === 'ar' ? 'rtl' : 'ltr';
    if (document.documentElement.dir !== dir) document.documentElement.dir = dir;
    observer.takeRecords(); // our own changes must not trigger another pass
    busy = false;
  }
  const observer = new MutationObserver(list => {
    if (busy) return;
    for (const m of list) {
      if (m.type === 'characterData') apply(m.target.parentNode || document.body);
      else m.addedNodes.forEach(n => { if (n.nodeType === 3) apply(n.parentNode); else if (n.nodeType === 1) apply(n); });
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  const nativePrompt = window.prompt.bind(window), nativeAlert = window.alert.bind(window);
  window.prompt = (m, d) => nativePrompt(lang === 'ar' ? toAr(m) : m, d);
  window.alert = m => nativeAlert(lang === 'ar' ? toAr(m) : m);
  const nativeConfirm = window.confirm.bind(window);
  window.confirm = m => nativeConfirm(lang === 'ar' ? toAr(m) : m);
  const box = document.getElementById('lang');
  if (!box) return;
  box.options[0].textContent = 'English';
  box.options[1].textContent = 'العربية';
  box.value = lang;
  box.addEventListener('change', () => {
    lang = box.value === 'ar' ? 'ar' : 'en';
    try { localStorage.setItem('parts-desk-lang', lang); } catch {}
    if (window.parent !== window) window.parent.postMessage({ previewLang: lang }, '*');
    apply(document.body);
  });
  apply(document.body);
})();
