const MAX_INTERESTS = 10;
const MAX_LENGTH = 30;

// Cleans a list of interests: trimmed, lowercase, no duplicates.
// Returns { ok: true, value } or { ok: false, error }.
const parseInterests = (list) => {
  if (!Array.isArray(list)) {
    return { ok: false, error: "Interests must be a list" };
  }
  if (list.some((i) => typeof i !== "string")) {
    return { ok: false, error: "Each interest must be text" };
  }

  const value = [
    ...new Set(list.map((i) => i.toLowerCase().trim()).filter(Boolean)),
  ];
  if (value.some((i) => i.length > MAX_LENGTH)) {
    return {
      ok: false,
      error: `Each interest must be ${MAX_LENGTH} characters or fewer`,
    };
  }
  if (value.length > MAX_INTERESTS) {
    return {
      ok: false,
      error: `You can pick at most ${MAX_INTERESTS} interests`,
    };
  }
  return { ok: true, value };
};

module.exports = { parseInterests };
