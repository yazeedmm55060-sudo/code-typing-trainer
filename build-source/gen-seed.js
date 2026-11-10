// Generates fictional training data. Part numbers, people, suppliers and work orders are invented.
const fs = require('fs'), path = require('path');
const out = process.argv[2];
const users = [
  ['tech', 'Salem Al-Otaibi', 'technician', 'RUH'], ['tech2', 'Majed Al-Ghamdi', 'technician', 'JED'], ['tech3', 'Nawaf Al-Dossari', 'technician', 'DMM'],
  ['super', 'Khalid Al-Shehri', 'supervisor', 'RUH'], ['super2', 'Reem Al-Qahtani', 'supervisor', 'JED'],
  ['store', 'Turki Al-Mutairi', 'storekeeper', 'RUH'], ['store2', 'Hind Al-Zahrani', 'storekeeper', 'JED'], ['store3', 'Faisal Al-Anazi', 'storekeeper', 'DMM'], ['admin', 'System Administrator', 'admin', 'ALL'],
].map(([username, fullName, role, station]) => ({ username, fullName, role, station }));
const S = ['Najd Aero Supply', 'Gulf Avionics Trading', 'Red Sea Technical Parts', 'Eastern Province Aero Logistics', 'Arabian Ground Equipment Co.'];
//   number, description, ata, unit, condition, station-bin, stock, min, cost, supplier, lead days, shelf-life days (0 = none)
const raw = [
  ['TL29-4471-02', 'Hydraulic pump seal kit', '29', 'KIT', 'New', 'RUH-A-12-03', 18, 10, 1840, 0, 21, 410],
  ['TL29-1180-07', 'Hydraulic filter element, 5 micron', '29', 'EA', 'New', 'RUH-A-12-07', 26, 14, 465, 0, 14, 0],
  ['TL29-3302-11', 'Pressure relief valve', '29', 'EA', 'Overhauled', 'JED-B-04-01', 3, 2, 12750, 2, 45, 0],
  ['TL29-9015-01', 'Hydraulic fluid, phosphate ester, 1 gal', '29', 'GAL', 'New', 'RUH-H-01-02', 38, 20, 390, 0, 10, 62],
  ['TL32-2240-05', 'Main wheel brake assembly', '32', 'EA', 'Overhauled', 'RUH-C-02-01', 4, 4, 48600, 2, 60, 0],
  ['TL32-7718-03', 'Nose landing gear tire 27x7.75', '32', 'EA', 'New', 'RUH-C-05-02', 12, 8, 2980, 3, 30, 540],
  ['TL32-7720-03', 'Main landing gear tire H44.5x16.5', '32', 'EA', 'New', 'JED-C-05-04', 7, 10, 5450, 3, 30, 480],
  ['TL32-4406-09', 'Shimmy damper seal set', '32', 'SET', 'New', 'DMM-A-08-02', 9, 5, 730, 0, 18, 300],
  ['TL24-5512-01', 'Main ship battery, 24V 40Ah', '24', 'EA', 'Serviceable', 'RUH-D-01-05', 5, 3, 16900, 1, 35, 0],
  ['TL24-1093-14', 'Generator control relay', '24', 'EA', 'New', 'JED-D-03-03', 2, 4, 8350, 1, 42, 0],
  ['TL24-7004-22', 'Circuit breaker, 15A', '24', 'EA', 'New', 'RUH-D-06-11', 64, 25, 210, 1, 12, 0],
  ['TL24-7004-25', 'Circuit breaker, 25A', '24', 'EA', 'New', 'RUH-D-06-12', 47, 25, 235, 1, 12, 0],
  ['TL28-7710-06', 'Fuel filter element', '28', 'EA', 'New', 'RUH-B-21-01', 32, 12, 620, 0, 16, 0],
  ['TL28-2265-04', 'Boost pump, fuel tank', '28', 'EA', 'Overhauled', 'DMM-B-02-01', 2, 2, 37400, 2, 75, 0],
  ['TL28-8841-10', 'Fuel tank sealant, two-part kit', '28', 'KIT', 'New', 'RUH-H-03-06', 15, 8, 540, 0, 7, 38],
  ['TL34-2093-12', 'Antenna coaxial connector set', '34', 'SET', 'New', 'RUH-C-04-09', 4, 6, 980, 1, 28, 0],
  ['TL34-6120-02', 'Pitot probe heater element', '34', 'EA', 'New', 'JED-D-07-02', 6, 4, 4210, 1, 40, 0],
  ['TL34-3307-08', 'Static port gasket', '34', 'EA', 'New', 'RUH-C-04-14', 58, 20, 75, 1, 10, 720],
  ['TL36-1145-03', 'Bleed air duct clamp', '36', 'EA', 'New', 'RUH-A-15-05', 41, 20, 310, 2, 20, 0],
  ['TL36-5560-01', 'Pressure regulating valve', '36', 'EA', 'Overhauled', 'JED-B-06-02', 1, 2, 26300, 2, 90, 0],
  ['TL21-7002-05', 'Cabin air filter, HEPA', '21', 'EA', 'New', 'RUH-A-18-01', 22, 16, 1125, 0, 15, 0],
  ['TL21-3390-02', 'Air cycle machine bearing kit', '21', 'KIT', 'New', 'DMM-A-11-03', 5, 3, 7680, 2, 50, 0],
  ['TL71-4128-16', 'Engine mount bushing', '71', 'EA', 'New', 'RUH-E-02-04', 16, 8, 2340, 2, 38, 0],
  ['TL72-9033-07', 'Igniter plug', '72', 'EA', 'New', 'RUH-E-05-02', 13, 12, 1985, 2, 33, 0],
  ['TL72-1620-04', 'Oil filter, engine', '72', 'EA', 'New', 'JED-E-01-06', 29, 18, 445, 0, 14, 0],
  ['TL79-9012-02', 'Turbine engine oil, 1 qt', '79', 'QT', 'New', 'RUH-H-02-01', 144, 96, 58, 0, 9, 74],
  ['TL79-4401-05', 'Oil cooler O-ring set', '79', 'SET', 'New', 'DMM-A-08-11', 21, 10, 165, 0, 11, 620],
  ['TL27-3381-09', 'Flap actuator rod end', '27', 'EA', 'New', 'RUH-C-09-03', 6, 4, 6120, 2, 55, 0],
  ['TL27-5102-02', 'Control cable, 3/16 in, 25 ft', '27', 'EA', 'New', 'JED-C-09-01', 8, 5, 1490, 0, 24, 0],
  ['TL33-2204-11', 'LED landing light', '33', 'EA', 'New', 'RUH-D-09-02', 10, 6, 3275, 1, 22, 0],
  ['TL33-6607-01', 'Navigation light lens', '33', 'EA', 'New', 'RUH-D-09-05', 17, 8, 340, 1, 18, 0],
  ['TL51-0044-18', 'Corrosion inhibiting primer, 1 L', '51', 'L', 'New', 'RUH-H-04-03', 11, 8, 268, 0, 6, 29],
  ['TL20-3321-01', 'Safety lockwire, 0.032 in, 1 lb', '20', 'EA', 'New', 'RUH-F-01-02', 34, 15, 142, 0, 5, 0],
  ['TL20-7815-44', 'Hex bolt, AN4 series, pack of 25', '20', 'PK', 'New', 'JED-F-02-08', 52, 30, 96, 0, 5, 0],
  ['GSE-1185-03', 'Ground power cable, 28V DC', 'GSE', 'EA', 'Serviceable', 'RUH-G-02-02', 7, 3, 4150, 4, 26, 0],
  ['GSE-2240-01', 'Universal tow bar head', 'GSE', 'EA', 'Serviceable', 'JED-G-01-01', 3, 2, 8820, 4, 34, 0],
  ['GSE-6052-07', 'Hydraulic jack seal kit', 'GSE', 'KIT', 'New', 'DMM-G-03-04', 6, 4, 640, 4, 20, 355],
];
const parts = raw.map(r => ({
  number: r[0], name: r[1], ata: r[2], unit: r[3], condition: r[4], location: r[5], stock: r[6], minimum: r[7],
  unitCost: r[8], supplier: S[r[9]], leadDays: r[10], expiresInDays: r[11],
}));
const st = ['RUH', 'JED', 'DMM'];
const techs = ['Salem Al-Otaibi', 'Majed Al-Ghamdi', 'Nawaf Al-Dossari'], techUser = ['tech', 'tech2', 'tech3'];
const sup = ['Khalid Al-Shehri', 'Reem Al-Qahtani'], stor = ['Turki Al-Mutairi', 'Hind Al-Zahrani'];
const fleet = ['TL-201', 'TL-204', 'TL-207', 'TL-212', 'TL-215', 'TL-218', 'TL-223'];
//   part index, qty, priority, status, age hours, note
const rq = [
  [4, 1, 'AOG', 'Submitted', 6.5, 'Brake wear pin below limit found on transit check'],
  [9, 1, 'AOG', 'Approved', 2.2, 'Generator offline, aircraft grounded at station'],
  [0, 1, 'Urgent', 'Approved', 19, 'Seal leak during scheduled inspection'],
  [15, 2, 'Urgent', 'Submitted', 30, 'Connector corrosion reported on ground test'],
  [6, 2, 'Urgent', 'Submitted', 8, 'Tire worn to limit, replacement before next rotation'],
  [12, 2, 'Routine', 'Submitted', 11, 'A-check task card 28-11'],
  [24, 4, 'Routine', 'Approved', 40, 'Scheduled oil service'],
  [32, 2, 'Routine', 'Submitted', 95, 'Consumables for zone inspection'],
  [18, 3, 'Routine', 'Approved', 80, 'Duct clamp replacement per task card 36-04'],
  [20, 2, 'Routine', 'Issued', 120, 'Cabin filter replacement'],
  [13, 1, 'AOG', 'Issued', 150, 'Boost pump failed on pre-flight'],
  [5, 2, 'Urgent', 'Issued', 58, 'Nose tire change'],
  [11, 6, 'Routine', 'Issued', 210, 'Stock top-up for line station'],
  [25, 12, 'Routine', 'Issued', 170, 'Oil replenishment'],
  [29, 1, 'Urgent', 'Issued', 66, 'Landing light inoperative'],
  [2, 1, 'Urgent', 'Rejected', 74, 'Duplicate of a work order already actioned'],
  [33, 10, 'Routine', 'Rejected', 130, 'Quantity exceeds task card requirement'],
  [21, 1, 'Routine', 'Submitted', 15, 'Air cycle machine noise, troubleshooting'],
  [8, 1, 'Urgent', 'Approved', 21, 'Battery capacity test failed'],
  [27, 1, 'Routine', 'Submitted', 44, 'Rod end play above limit'],
];
const requests = rq.map((r, i) => {
  const who = i % 3, age = r[4];
  const reqBy = techUser[who], s = who === 1 ? 1 : 0;
  const events = [{ action: 'Submitted', actor: techs[who], ageHours: age }];
  if (r[3] === 'Approved' || r[3] === 'Issued') events.push({ action: 'Approved', actor: sup[s], ageHours: +(age * 0.8).toFixed(2) });
  if (r[3] === 'Issued') events.push({ action: 'Issued', actor: stor[s], ageHours: +(age * 0.55).toFixed(2) });
  if (r[3] === 'Rejected') events.push({ action: 'Rejected: ' + r[5], actor: sup[s], ageHours: +(age * 0.7).toFixed(2) });
  return { part: parts[r[0]].number, quantity: r[1], priority: r[2], status: r[3], workOrder: 'WO-26' + String(14208 + i * 37), aircraft: fleet[i % fleet.length], station: st[who], note: r[5], requestedBy: reqBy, ageHours: age, events };
});
// Lots: where each quantity physically sits, with its certificate and shelf life.
let seq = 3100;
const lots = [];
const addLot = (p, station, bin, quantity, expiresInDays, receivedDaysAgo) => {
  seq += 7;
  const cert = p.condition === 'New' ? 'Form 8130-3' : p.condition === 'Overhauled' ? 'Form 1 Release' : 'CoC';
  const lot = { part: p.number, lotNumber: 'L26-' + seq, certificate: cert + ' / C' + (seq * 3), station, bin, quantity, expiresInDays: expiresInDays || 0, receivedDaysAgo };
  lots.push(lot); return lot;
};
parts.forEach((p, i) => {
  const [station, ...rest] = p.location.split('-');
  const bin = rest.join('-');
  const second = p.stock >= 6 ? Math.floor(p.stock * 0.3) : 0;
  addLot(p, station, bin, p.stock - second, p.expiresInDays, 40 + i * 3);
  if (second) addLot(p, st[(st.indexOf(station) + 1) % 3], bin, second, p.expiresInDays ? p.expiresInDays + 120 : 0, 12 + i);
});
const onStation = (number, station) => lots.filter(l => l.part === number && l.station === station).reduce((a, l) => a + l.quantity, 0);
requests.forEach(r => {
  if (r.status === 'Approved' && onStation(r.part, r.station) < r.quantity) {
    addLot(parts.find(p => p.number === r.part), r.station, 'T-01-01', r.quantity + 2, 0, 9);
  }
  if (r.status === 'Issued') {
    const ev = r.events.find(e => e.action === 'Issued');
    r.issues = [{ lot: lots.find(l => l.part === r.part).lotNumber, quantity: r.quantity, ageHours: ev.ageHours }];
  }
});
// Roughly three months of closed work, so demand and SLA reports have real history.
let rnd = 20261109;
const next = n => { rnd = (rnd * 1103515245 + 12345) % 2147483648; return rnd % n; };
const notes = ['Scheduled task card replacement', 'Found worn on inspection', 'Line maintenance defect', 'Replacement after troubleshooting', 'Heavy check requirement'];
for (let i = 0; i < 70; i++) {
  const p = parts[next(parts.length)], who = next(3), s = who === 1 ? 1 : 0;
  const priority = ['AOG', 'Urgent', 'Urgent', 'Routine', 'Routine', 'Routine', 'Routine'][next(7)];
  const limit = { AOG: 4, Urgent: 24, Routine: 72 }[priority];
  const hours = +(limit * (0.25 + next(120) / 100)).toFixed(2);
  const age = 120 + next(1950), issuedAge = +(age - hours).toFixed(2);
  const quantity = 1 + next(Math.max(2, Math.min(4, Math.ceil(p.minimum / 4))));
  requests.push({
    part: p.number, quantity, priority, status: 'Issued', workOrder: 'WO-26' + (13100 + i * 13), aircraft: fleet[next(fleet.length)], station: st[who],
    note: notes[next(notes.length)], requestedBy: techUser[who], ageHours: age,
    events: [{ action: 'Submitted', actor: techs[who], ageHours: age }, { action: 'Approved', actor: sup[s], ageHours: +(age - hours * 0.4).toFixed(2) }, { action: 'Issued', actor: stor[s], ageHours: issuedAge }],
    issues: [{ lot: lots.find(l => l.part === p.number).lotNumber, quantity, ageHours: issuedAge }],
  });
}
// part index, qty, received, status, ordered days ago, expected days ago, received days ago
const purchaseOrders = [
  [6, 12, 0, 'Open', 18, -12, null], [9, 6, 0, 'Open', 50, 8, null], [19, 3, 1, 'Open', 95, 5, null], [15, 12, 4, 'Open', 20, -8, null],
  [31, 10, 10, 'Closed', 40, 34, 36], [0, 15, 15, 'Closed', 60, 39, 41], [12, 20, 20, 'Closed', 44, 28, 25], [24, 30, 30, 'Closed', 36, 22, 24],
  [7, 8, 8, 'Closed', 70, 52, 47], [22, 10, 10, 'Closed', 75, 37, 39], [29, 10, 10, 'Closed', 58, 36, 30], [34, 3, 3, 'Closed', 90, 64, 64],
].map(r => ({ part: parts[r[0]].number, quantity: r[1], received: r[2], status: r[3], orderedDaysAgo: r[4], expectedDaysAgo: r[5], receivedDaysAgo: r[6] }));
fs.writeFileSync(path.join(out, 'seed-data.json'), JSON.stringify({ users, parts, lots, requests, purchaseOrders }, null, 2) + '\n');
console.log(users.length, 'users', parts.length, 'parts', lots.length, 'lots', requests.length, 'requests', purchaseOrders.length, 'POs');
