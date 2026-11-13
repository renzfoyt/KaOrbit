// Returns an error message, or null when the password is acceptable
const checkPassword = (pw) => {
  if (typeof pw !== "string" || !pw) return "Password is required";
  if (pw.length < 8) return "Password must be at least 8 characters";
  if (Buffer.byteLength(pw, "utf8") > 72) {
    return "Password must be 72 bytes or fewer";
  }
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) {
    return "Password must include at least one letter and one number";
  }
  return null;
};

module.exports = { checkPassword };
