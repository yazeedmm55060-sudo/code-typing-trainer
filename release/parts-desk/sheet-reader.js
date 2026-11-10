// Reads the first sheet of an .xlsx file, or a .csv file, into { headers, items }.
// No outside packages: .xlsx is a zip of XML files, and Node can inflate zip entries.
const zlib = require("node:zlib");

const MAX_UNZIPPED = 40 * 1024 * 1024;

function unzip(buffer, wanted) {
  let end = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) {
    throw new Error("This is not a valid Excel file");
  }
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  const files = new Map();
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (at + 46 > buffer.length || buffer.readUInt32LE(at) !== 0x02014b50) {
      throw new Error("This is not a valid Excel file");
    }
    const method = buffer.readUInt16LE(at + 10);
    const size = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const extraLength = buffer.readUInt16LE(at + 30);
    const commentLength = buffer.readUInt16LE(at + 32);
    const local = buffer.readUInt32LE(at + 42);
    const name = buffer.toString("utf8", at + 46, at + 46 + nameLength);
    at = at + 46 + nameLength + extraLength + commentLength;
    if (!wanted(name)) {
      continue;
    }
    if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== 0x04034b50) {
      throw new Error("This is not a valid Excel file");
    }
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const raw = buffer.subarray(start, start + size);
    let data;
    if (method === 0) {
      data = raw;
    } else if (method === 8) {
      data = zlib.inflateRawSync(raw, { maxOutputLength: MAX_UNZIPPED });
    } else {
      throw new Error("This Excel file uses an unsupported compression");
    }
    total = total + data.length;
    if (total > MAX_UNZIPPED) {
      throw new Error("The file is too large");
    }
    files.set(name, data.toString("utf8"));
  }
  return files;
}

function decode(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (all, code) => {
    const lower = code.toLowerCase();
    if (lower === "lt") return "<";
    if (lower === "gt") return ">";
    if (lower === "amp") return "&";
    if (lower === "quot") return '"';
    if (lower === "apos") return "'";
    const number = lower.startsWith("#x") ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
    return Number.isFinite(number) && number >= 0 && number <= 0x10ffff ? String.fromCodePoint(number) : all;
  });
}

const textOf = (xml) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)]
  .map((match) => decode(match[1])).join("");

function attribute(attrs, name) {
  const match = new RegExp("(?:^|\\s)" + name + "=\"([^\"]*)\"").exec(attrs);
  return match ? decode(match[1]) : null;
}

function columnIndex(reference) {
  const letters = /^([A-Z]+)/.exec(reference || "");
  if (!letters) {
    return null;
  }
  let index = 0;
  for (const letter of letters[1]) {
    index = index * 26 + (letter.charCodeAt(0) - 64);
  }
  return index - 1;
}

function readXlsx(buffer) {
  const files = unzip(buffer, (name) => name.startsWith("xl/") && name.endsWith(".xml") || name.endsWith(".rels"));
  let sheetPath = "xl/worksheets/sheet1.xml";
  const workbook = files.get("xl/workbook.xml");
  const rels = files.get("xl/_rels/workbook.xml.rels");
  if (workbook && rels) {
    const first = /<sheet\b([^>]*)\/?>/.exec(workbook);
    const id = first && (attribute(first[1], "r:id") || attribute(first[1], "[a-zA-Z0-9]+:id"));
    for (const match of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
      if (attribute(match[1], "Id") === id) {
        const target = attribute(match[1], "Target") || "";
        sheetPath = target.startsWith("/") ? target.slice(1) : "xl/" + target.replace(/^\.\//, "");
      }
    }
  }
  const sheet = files.get(sheetPath);
  if (!sheet) {
    throw new Error("The Excel file has no sheet");
  }
  const shared = [...(files.get("xl/sharedStrings.xml") || "").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((match) => textOf(match[1]));
  const rows = [];
  for (const rowMatch of sheet.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row = [];
    let next = 0;
    for (const cellMatch of (rowMatch[1] || "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cellMatch[1];
      const body = cellMatch[2] || "";
      const index = columnIndex(attribute(attrs, "r")) ?? next;
      next = index + 1;
      const type = attribute(attrs, "t");
      const raw = /<v>([\s\S]*?)<\/v>/.exec(body);
      let value = "";
      if (type === "s") {
        value = raw ? shared[Number(raw[1])] ?? "" : "";
      } else if (type === "inlineStr") {
        value = textOf(body);
      } else if (raw) {
        value = decode(raw[1]);
      }
      if (index < 16384) {
        row[index] = value;
      }
    }
    rows.push(Array.from(row, (value) => value ?? ""));
  }
  return rows;
}

function readCsv(textValue) {
  const content = textValue.replace(/^﻿/, "");
  const firstLine = content.split(/\r?\n/, 1)[0];
  const delimiter = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ";" : ",";
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < content.length; i++) {
    const char = content[i];
    if (quoted) {
      if (char === '"' && content[i + 1] === '"') {
        cell = cell + '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell = cell + char;
      }
    } else if (char === '"' && cell === "") {
      quoted = true;
    } else if (char === delimiter) {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && content[i + 1] === "\n") {
        i++;
      }
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell = cell + char;
    }
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function readSheet(fileName, buffer) {
  const lower = fileName.toLowerCase();
  let rows;
  if (lower.endsWith(".xlsx")) {
    rows = readXlsx(buffer);
  } else if (lower.endsWith(".csv") || lower.endsWith(".txt")) {
    rows = readCsv(buffer.toString("utf8"));
  } else if (lower.endsWith(".xls")) {
    throw new Error("Old .xls files are not supported. In Excel choose Save As, then Excel Workbook (.xlsx) or CSV.");
  } else {
    throw new Error("Choose a CSV or Excel file");
  }
  const filled = rows.filter((row) => row.some((value) => String(value).trim() !== ""));
  if (filled.length === 0) {
    return { headers: [], items: [] };
  }
  const headers = filled[0].map((value) => String(value).trim().toLowerCase().replace(/[\s-]+/g, "_"));
  const items = filled.slice(1).map((row) => Object.fromEntries(headers.map((name, index) => [name, row[index] ?? ""]).filter(([name]) => name)));
  return { headers, items };
}

module.exports = { readSheet, readCsv, readXlsx };
