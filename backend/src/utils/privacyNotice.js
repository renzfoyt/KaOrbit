// Bump PRIVACY_NOTICE_VERSION in .env whenever the notice text changes
const currentVersion = () => process.env.PRIVACY_NOTICE_VERSION || "v1-draft";
const noticeUrl = () => process.env.PRIVACY_NOTICE_URL || null;

module.exports = { currentVersion, noticeUrl };
