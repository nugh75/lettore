const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const BACKEND_BASE_URL = process.env.BACKEND_BASE_URL || "http://localhost:8000";
const BACKEND_PUBLIC_URL = process.env.BACKEND_PUBLIC_URL || BACKEND_BASE_URL;

app.use(express.static(path.join(__dirname, "public")));

app.get("/config.json", (_req, res) => {
  res.json({ backendBaseUrl: BACKEND_PUBLIC_URL });
});

app.listen(PORT, () => {
  console.log(`Frontend avviato su http://localhost:${PORT}`);
});
