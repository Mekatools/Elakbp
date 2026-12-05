export class ValidationError extends Error {
  constructor(fields, message = "Please check the highlighted fields.") {
    super(message);
    this.name = "ValidationError";
    this.fields = fields;
  }
}

export function rejectUnknownFields(input, allowedKeys) {
  const allowed = new Set(allowedKeys);
  const unknown = Object.keys(input).filter((k) => !allowed.has(k));
  if (unknown.length > 0) {
    throw new ValidationError(
      { _form: `Unexpected field(s): ${unknown.slice(0, 5).join(", ")}` },
      "Request contains unrecognized fields."
    );
  }
}

function stripControlChars(str, allowNewlines) {
  let out = "";
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (allowNewlines && (code === 10 || code === 13)) {
      out += str[i];
      continue;
    }
    if (code >= 32 && code !== 127) {
      out += str[i];
    }
  }
  return out;
}

export function asString(val, field, { required = true, min = 0, max = 255, multiline = false } = {}) {
  if (val === undefined || val === null || val === "") {
    if (required) {
      throw new ValidationError({ [field]: "This field is required." });
    }
    return "";
  }
  if (typeof val !== "string") {
    throw new ValidationError({ [field]: "Must be text." });
  }
  const cleaned = stripControlChars(val, multiline).replace(/\r\n/g, "\n").trim();
  if (required && cleaned.length === 0) {
    throw new ValidationError({ [field]: "This field is required." });
  }
  if (cleaned.length > 0 && cleaned.length < min) {
    throw new ValidationError({ [field]: `Must be at least ${min} characters.` });
  }
  if (cleaned.length > max) {
    throw new ValidationError({ [field]: `Must be ${max} characters or fewer.` });
  }
  return cleaned;
}

export function asEnum(val, field, allowedValues, { required = true, defaultValue = undefined } = {}) {
  if (val === undefined || val === null || val === "") {
    if (defaultValue !== undefined) return defaultValue;
    if (required) throw new ValidationError({ [field]: "Please choose a valid option." });
    return null;
  }
  if (typeof val !== "string" || !allowedValues.includes(val)) {
    throw new ValidationError({ [field]: "Invalid selection." });
  }
  return val;
}

export function asEmail(val, field, { required = true, max = 160 } = {}) {
  const str = asString(val, field, { required, min: required ? 3 : 0, max });
  if (!str) return "";
  const normalized = str.toLowerCase();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  if (!emailRegex.test(normalized)) {
    throw new ValidationError({ [field]: "Enter a valid email address." });
  }
  return normalized;
}

export function asHttpsUrl(val, field, { required = false, max = 500 } = {}) {
  const str = asString(val, field, { required, min: required ? 10 : 0, max });
  if (!str) return null;
  try {
    const parsed = new URL(str);
    if (parsed.protocol !== "https:") {
      throw new ValidationError({ [field]: "URL must start with https://." });
    }
    return parsed.toString();
  } catch (err) {
    if (err instanceof ValidationError) throw err;
    throw new ValidationError({ [field]: "Enter a valid https:// URL." });
  }
}

export function asIsoUtc(val, field, { required = false } = {}) {
  const str = asString(val, field, { required, min: required ? 10 : 0, max: 32 });
  if (!str) return null;
  const date = new Date(str);
  if (Number.isNaN(date.getTime())) {
    throw new ValidationError({ [field]: "Enter a valid date and time." });
  }
  return date.toISOString();
}

export function asInt(val, field, { required = false, min = 0, max = 1000000, defaultValue = null } = {}) {
  if (val === undefined || val === null || val === "") {
    if (required) throw new ValidationError({ [field]: "This number is required." });
    return defaultValue;
  }
  const num = typeof val === "number" ? val : Number(val);
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new ValidationError({ [field]: `Must be a whole number between ${min} and ${max}.` });
  }
  return num;
}

export function asBoolFlag(val, field, { defaultValue = 0 } = {}) {
  if (val === undefined || val === null) return defaultValue;
  if (val === true || val === 1 || val === "1") return 1;
  if (val === false || val === 0 || val === "0") return 0;
  throw new ValidationError({ [field]: "Must be true or false." });
}

export function escapeLike(term) {
  return String(term).replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function pickSort(requested, allowlist, fallbackKey) {
  if (typeof requested === "string" && Object.hasOwn(allowlist, requested)) {
    return allowlist[requested];
  }
  return allowlist[fallbackKey];
}
