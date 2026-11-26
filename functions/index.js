const { onRequest } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");

admin.initializeApp();
const db = admin.firestore();

// 1x1 transparent PNG
const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64"
);

exports.track = onRequest({ cors: true }, async (req, res) => {
  const trackId = typeof req.query.id === "string" ? req.query.id.trim() : "";
  const uid = typeof req.query.u === "string" ? req.query.u.trim() : "";

  if (trackId && uid) {
    try {
      const ref = db.doc(`users/${uid}/trackedEmails/${trackId}`);
      await ref.set(
        {
          openCount: admin.firestore.FieldValue.increment(1),
          lastOpenedAt: admin.firestore.FieldValue.serverTimestamp()
        },
        { merge: true }
      );
    } catch (err) {
      console.error("Failed to log email open:", err);
    }
  }

  res.set({
    "Content-Type": "image/png",
    "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
    Pragma: "no-cache",
    Expires: "0"
  });
  res.status(200).send(PIXEL_PNG);
});
