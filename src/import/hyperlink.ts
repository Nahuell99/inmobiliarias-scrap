import type ExcelJS from "exceljs";
import { asText } from "../domain/normalize.js";

const HYPERLINK_RE = /HYPERLINK\(\s*"([^"]+)"/i;

export function extractUrlFromText(value: unknown): string | null {
  const text = asText(value);
  if (!text) return null;
  const formulaMatch = text.match(HYPERLINK_RE);
  if (formulaMatch?.[1]) return formulaMatch[1];
  if (/^https?:\/\//i.test(text)) return text;
  return null;
}

export function cellFormula(cell: ExcelJS.Cell): string | null {
  const value = cell.value;
  if (typeof value === "string" && value.startsWith("=")) return value;
  if (value && typeof value === "object") {
    if ("formula" in value && typeof value.formula === "string") {
      return value.formula;
    }
    if ("sharedFormula" in value && typeof value.sharedFormula === "string") {
      return value.sharedFormula;
    }
  }
  return null;
}

export function cellUrl(cell: ExcelJS.Cell): string | null {
  const direct = cell.hyperlink;
  if (typeof direct === "string" && direct) return direct;
  if (direct && typeof direct === "object" && "hyperlink" in direct) {
    const nested = (direct as { hyperlink?: unknown }).hyperlink;
    if (typeof nested === "string") return nested;
  }
  const formula = cellFormula(cell);
  const fromFormula = extractUrlFromText(formula);
  if (fromFormula) return fromFormula;
  return extractUrlFromText(cell.text) ?? extractUrlFromText(cell.value);
}

export function cellRaw(cell: ExcelJS.Cell): unknown {
  if (cell.result !== undefined && cell.result !== null) {
    return unwrapCellValue(cell.result);
  }
  const unwrapped = unwrapCellValue(cell.value);
  if (unwrapped !== null && unwrapped !== undefined && unwrapped !== "") {
    return unwrapped;
  }
  if (cell.text && cell.text !== "") return cell.text;
  return unwrapped ?? null;
}

function unwrapCellValue(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  if ("result" in record && record.result !== undefined) {
    return unwrapCellValue(record.result);
  }
  // Una fórmula sin resultado guardado no es un dato: queda vacía.
  if ("formula" in record || "sharedFormula" in record) return null;
  if (typeof record.text === "string") return record.text;
  if (Array.isArray(record.richText)) {
    return record.richText
      .map((part) =>
        part && typeof part === "object" && "text" in part
          ? String((part as { text: unknown }).text)
          : "",
      )
      .join("");
  }
  if ("error" in record) return record.error;
  return value;
}
