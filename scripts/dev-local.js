const path = require('path');
const express = require('express');
const apiApp = require('../api/index');

const app = express();
const port = Number(process.env.PORT || 3000);
const publicDir = path.join(__dirname, '..', 'public');

app.use(express.static(publicDir));

app.get('/', (_req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.get('/admin', (_req, res) => {
  res.sendFile(path.join(publicDir, 'admin.html'));
});

app.get('/student', (_req, res) => {
  res.sendFile(path.join(publicDir, 'student.html'));
});

app.get('/organizer', (_req, res) => {
  res.sendFile(path.join(publicDir, 'organizer.html'));
});

app.use(apiApp);

app.listen(port, () => {
  console.log(`Local app server is running on http://127.0.0.1:${port}`);
});
