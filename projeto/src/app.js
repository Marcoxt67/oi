const express = require('express');
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const STATIC_DIR = path.resolve(__dirname, '..', 'LibrasV5-main');
const DB_PATH = path.join(__dirname, 'data.sqlite');
const LOG_PATH = path.join(__dirname, 'server.log');
const SESSION_DURATION_MS = 1000 * 60 * 60 * 24; // 24 horas

const db = new Database(DB_PATH);

initDatabase();

app.use(express.json({ limit: '10kb' }));
app.use(express.urlencoded({ extended: false, limit: '10kb' }));
app.use(securityHeaders);
app.use(requestLogger);
app.use(express.static(STATIC_DIR, { index: false }));
app.use(express.static(STATIC_DIR));

app.post('/api/register', (req, res) => {
  const name = sanitize(req.body.name);
  const email = sanitize(req.body.email).toLowerCase();
  const password = String(req.body.password || '');

  if (!validateName(name) || !validateEmail(email) || !validatePassword(password)) {
    logEvent('Bad request during registration', 'warn', req);
    return res.status(400).json({ error: 'Dados inválidos. Verifique nome, email e senha.' });
  }

  try {
    const existingUser = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (existingUser) {
      logEvent('Registration failed: email already registered', 'warn', req);
      return res.status(409).json({ error: 'Email já cadastrado.' });
    }

    const salt = generateSalt();
    const passwordHash = hashPassword(password, salt);
    const now = new Date().toISOString();

    const result = db
      .prepare(
        'INSERT INTO users (name, email, password_hash, password_salt, created_at, photo, banner, bio, xp, streak, friends, public_account, show_sources) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(name, email, passwordHash, salt, now, 'https://i.pravatar.cc/300', '', 'Aprendendo Libras 🚀', 0, 1, 0, 1, 1);

    logEvent('User registered successfully', 'info', req, { userId: result.lastInsertRowid });
    return res.status(201).json({ message: 'Conta criada com sucesso.' });
  } catch (error) {
    logEvent('Erro interno no registro', 'error', req, { message: error.message });
    return res.status(500).json({ error: 'Erro interno do servidor.' });
  }
});

app.post('/api/login', (req, res) => {
  const email = sanitize(req.body.email).toLowerCase();
  const password = String(req.body.password || '');

  if (!validateEmail(email) || !password) {
    logEvent('Invalid login attempt', 'warn', req);
    return res.status(400).json({ error: 'Email ou senha inválidos.' });
  }

  try {
    const user = db
      .prepare('SELECT id, name, email, password_hash, password_salt FROM users WHERE email = ?')
      .get(email);

    if (!user) {
      logEvent('Login failed: user not found', 'warn', req);
      return res.status(401).json({ error: 'Usuário ou senha incorretos.' });
    }

    if (!verifyPassword(password, user.password_hash, user.password_salt)) {
      logEvent('Login failed: incorrect password', 'warn', req, { userId: user.id });
      return res.status(401).json({ error: 'Usuário ou senha incorretos.' });
    }

    const token = createSession(user.id, getClientIp(req), req.headers['user-agent'] || 'unknown');
    res.cookie('session_token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: SESSION_DURATION_MS,
    });

    logEvent('Login successful', 'info', req, { userId: user.id });
    return res.json({ message: 'Login efetuado.', user: { id: user.id, name: user.name, email: user.email } });
  } catch (error) {
    logEvent('Erro interno no login', 'error', req, { message: error.message });
    return res.status(500).json({ error: 'Erro interno do servidor.' });
  }
});

app.post('/api/logout', authMiddleware, (req, res) => {
  try {
    destroySession(req.session.token);
    res.clearCookie('session_token');
    logEvent('Logout successful', 'info', req, { userId: req.auth.userId });
    return res.json({ message: 'Sessão encerrada.' });
  } catch (error) {
    logEvent('Error during logout', 'error', req, { message: error.message });
    return res.status(500).json({ error: 'Erro interno do servidor.' });
  }
});

app.get('/api/me', authMiddleware, (req, res) => {
  try {
    const user = getUserById(req.auth.userId);
    if (!user) {
      return res.status(404).json({ error: 'Usuário não encontrado.' });
    }
    return res.json({ user });
  } catch (error) {
    logEvent('Error fetching user', 'error', req, { message: error.message });
    return res.status(500).json({ error: 'Erro interno do servidor.' });
  }
});

app.post('/api/profile', authMiddleware, (req, res) => {
  const bio = sanitize(req.body.bio || '');
  const photo = String(req.body.photo || '');
  const banner = String(req.body.banner || '');
  const publicAccount = Boolean(req.body.publicAccount);
  const showSources = Boolean(req.body.showSources);

  if (bio.length > 300) {
    return res.status(400).json({ error: 'Biografia muito longa.' });
  }

  try {
    db.prepare(
      'UPDATE users SET bio = ?, photo = ?, banner = ?, public_account = ?, show_sources = ? WHERE id = ?'
    ).run(bio, photo, banner, publicAccount ? 1 : 0, showSources ? 1 : 0, req.auth.userId);

    const user = getUserById(req.auth.userId);
    logEvent('Profile updated successfully', 'info', req, { userId: req.auth.userId });
    return res.json({ user });
  } catch (error) {
    logEvent('Error updating profile', 'error', req, { message: error.message, userId: req.auth.userId });
    return res.status(500).json({ error: 'Erro interno do servidor.' });
  }
});

app.post('/api/quiz/start', authMiddleware, (req, res) => {
  try {
    const numQuestions = Math.min(Number(req.body.numQuestions) || 10, 20);
    const now = new Date().toISOString();
    const result = db
      .prepare('INSERT INTO quiz_sessions (user_id, total_questions, created_at) VALUES (?, ?, ?)')
      .run(req.auth.userId, numQuestions, now);

    logEvent('Quiz session started', 'info', req, { userId: req.auth.userId, sessionId: result.lastInsertRowid });
    return res.json({ sessionId: result.lastInsertRowid, numQuestions });
  } catch (error) {
    logEvent('Error starting quiz', 'error', req, { message: error.message, userId: req.auth.userId });
    return res.status(500).json({ error: 'Erro ao iniciar quiz.' });
  }
});

app.get('/api/quiz/questions/:sessionId', authMiddleware, (req, res) => {
  try {
    const sessionId = Number(req.params.sessionId);
    const session = db
      .prepare('SELECT * FROM quiz_sessions WHERE id = ? AND user_id = ?')
      .get(sessionId, req.auth.userId);

    if (!session) {
      return res.status(404).json({ error: 'Sessão não encontrada.' });
    }

    const questions = db
      .prepare('SELECT id, question, image_url, options FROM quiz_questions ORDER BY RANDOM() LIMIT ?')
      .all(session.total_questions);

    return res.json({ questions });
  } catch (error) {
    logEvent('Error fetching questions', 'error', req, { message: error.message });
    return res.status(500).json({ error: 'Erro ao buscar perguntas.' });
  }
});

app.post('/api/quiz/answer', authMiddleware, (req, res) => {
  const sessionId = Number(req.body.sessionId);
  const questionId = Number(req.body.questionId);
  const userAnswer = sanitize(req.body.userAnswer);

  if (!sessionId || !questionId || !userAnswer) {
    return res.status(400).json({ error: 'Dados inválidos.' });
  }

  try {
    const session = db
      .prepare('SELECT * FROM quiz_sessions WHERE id = ? AND user_id = ?')
      .get(sessionId, req.auth.userId);

    if (!session) {
      return res.status(404).json({ error: 'Sessão não encontrada.' });
    }

    const question = db
      .prepare('SELECT correct_answer FROM quiz_questions WHERE id = ?')
      .get(questionId);

    if (!question) {
      return res.status(404).json({ error: 'Pergunta não encontrada.' });
    }

    const isCorrect = userAnswer === question.correct_answer ? 1 : 0;
    const now = new Date().toISOString();

    db.prepare(
      'INSERT INTO quiz_answers (quiz_session_id, question_id, user_answer, is_correct, answered_at) VALUES (?, ?, ?, ?, ?)'
    ).run(sessionId, questionId, userAnswer, isCorrect, now);

    if (isCorrect) {
      db.prepare('UPDATE quiz_sessions SET score = score + 1 WHERE id = ?').run(sessionId);
    }

    logEvent('Answer submitted', 'info', req, {
      userId: req.auth.userId,
      sessionId,
      questionId,
      correct: Boolean(isCorrect),
    });
    return res.json({ correct: Boolean(isCorrect) });
  } catch (error) {
    logEvent('Error processing answer', 'error', req, { message: error.message, userId: req.auth.userId });
    return res.status(500).json({ error: 'Erro ao processar resposta.' });
  }
});

app.post('/api/quiz/finish', authMiddleware, (req, res) => {
  const sessionId = Number(req.body.sessionId);
  const timeSpentSeconds = Number(req.body.timeSpent) || 0;

  if (!sessionId) {
    return res.status(400).json({ error: 'ID de sessão inválido.' });
  }

  try {
    const session = db
      .prepare('SELECT * FROM quiz_sessions WHERE id = ? AND user_id = ?')
      .get(sessionId, req.auth.userId);

    if (!session) {
      return res.status(404).json({ error: 'Sessão não encontrada.' });
    }

    const now = new Date().toISOString();
    db.prepare('UPDATE quiz_sessions SET completed_at = ?, time_spent_seconds = ? WHERE id = ?').run(now, timeSpentSeconds, sessionId);

    const updated = db.prepare('SELECT * FROM quiz_sessions WHERE id = ?').get(sessionId);
    db.prepare('UPDATE users SET xp = xp + ? WHERE id = ?').run(10 * updated.score, req.auth.userId);

    logEvent('Quiz completed', 'info', req, { userId: req.auth.userId, sessionId, score: updated.score });
    return res.json({ score: updated.score, total: updated.total_questions, xpGained: 10 * updated.score });
  } catch (error) {
    logEvent('Error completing quiz', 'error', req, { message: error.message, userId: req.auth.userId });
    return res.status(500).json({ error: 'Erro ao finalizar quiz.' });
  }
});

app.get('/api/quiz/history', authMiddleware, (req, res) => {
  try {
    const history = db
      .prepare(
        'SELECT id, score, total_questions, time_spent_seconds, created_at, completed_at FROM quiz_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 10'
      )
      .all(req.auth.userId);
    return res.json({ history });
  } catch (error) {
    logEvent('Error fetching quiz history', 'error', req, { message: error.message, userId: req.auth.userId });
    return res.status(500).json({ error: 'Erro ao buscar histórico.' });
  }
});

app.get('/api/session-check', authMiddleware, (req, res) => {
  return res.json({ active: true, user: req.auth });
});

app.use((req, res) => {
  res.status(404).json({ error: 'Resource not found.' });
});

app.use((err, req, res, next) => {
  logEvent('Middleware error', 'error', err, { message: err.message });
  return res.status(500).json({ error: 'Server error.' });
});

app.listen(PORT, () => console.log(`Backend iniciado em http://localhost:${PORT}`));

function initDatabase() {
  db.prepare(
    'CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, password_salt TEXT NOT NULL, created_at TEXT NOT NULL, photo TEXT DEFAULT "", banner TEXT DEFAULT "", bio TEXT DEFAULT "", xp INTEGER DEFAULT 0, streak INTEGER DEFAULT 0, friends INTEGER DEFAULT 0, public_account INTEGER DEFAULT 1, show_sources INTEGER DEFAULT 1)'
  ).run();

  db.prepare(
    'CREATE TABLE IF NOT EXISTS sessions(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, token TEXT NOT NULL UNIQUE, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, ip TEXT, user_agent TEXT, FOREIGN KEY(user_id) REFERENCES users(id))'
  ).run();

  db.prepare(
    'CREATE TABLE IF NOT EXISTS logs(id INTEGER PRIMARY KEY AUTOINCREMENT, event TEXT NOT NULL, severity TEXT NOT NULL, source TEXT NOT NULL, user_id INTEGER, ip TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)'
  ).run();

  db.prepare(
    'CREATE TABLE IF NOT EXISTS quiz_questions(id INTEGER PRIMARY KEY AUTOINCREMENT, question TEXT NOT NULL, image_url TEXT DEFAULT "", correct_answer TEXT NOT NULL, options TEXT NOT NULL, category TEXT DEFAULT "general", difficulty TEXT DEFAULT "medium", created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)'
  ).run();

  db.prepare(
    'CREATE TABLE IF NOT EXISTS quiz_sessions(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, score INTEGER DEFAULT 0, total_questions INTEGER DEFAULT 0, time_spent_seconds INTEGER DEFAULT 0, created_at TEXT NOT NULL, completed_at TEXT, FOREIGN KEY(user_id) REFERENCES users(id))'
  ).run();

  db.prepare(
    'CREATE TABLE IF NOT EXISTS quiz_answers(id INTEGER PRIMARY KEY AUTOINCREMENT, quiz_session_id INTEGER NOT NULL, question_id INTEGER NOT NULL, user_answer TEXT NOT NULL, is_correct INTEGER NOT NULL, answered_at TEXT NOT NULL, FOREIGN KEY(quiz_session_id) REFERENCES quiz_sessions(id), FOREIGN KEY(question_id) REFERENCES quiz_questions(id))'
  ).run();

  migrateUserSchema();
  seedQuizQuestions();
}

function migrateUserSchema() {
  const existingColumns = db.prepare('PRAGMA table_info(users)').all().map((column) => column.name);
  const migrations = [
    { name: 'photo', sql: 'ALTER TABLE users ADD COLUMN photo TEXT DEFAULT ""' },
    { name: 'banner', sql: 'ALTER TABLE users ADD COLUMN banner TEXT DEFAULT ""' },
    { name: 'bio', sql: 'ALTER TABLE users ADD COLUMN bio TEXT DEFAULT ""' },
    { name: 'xp', sql: 'ALTER TABLE users ADD COLUMN xp INTEGER DEFAULT 0' },
    { name: 'streak', sql: 'ALTER TABLE users ADD COLUMN streak INTEGER DEFAULT 0' },
    { name: 'friends', sql: 'ALTER TABLE users ADD COLUMN friends INTEGER DEFAULT 0' },
    { name: 'public_account', sql: 'ALTER TABLE users ADD COLUMN public_account INTEGER DEFAULT 1' },
    { name: 'show_sources', sql: 'ALTER TABLE users ADD COLUMN show_sources INTEGER DEFAULT 1' },
  ];

  migrations.forEach((migration) => {
    if (!existingColumns.includes(migration.name)) {
      try {
        db.prepare(migration.sql).run();
      } catch (err) {
        console.error('Falha ao migrar coluna:', migration.name, err.message);
      }
    }
  });
}

function seedQuizQuestions() {
  const count = db.prepare('SELECT COUNT(*) as cnt FROM quiz_questions').get().cnt;
  if (count > 0) {
    return;
  }

  const questions = [
    {
      question: 'Qual é o sinal de "Olá" em Libras?',
      image_url: '',
      correct_answer: 'Mão aberta com dedos juntos, movendo de lado a lado',
      options: JSON.stringify([
        'Mão aberta com dedos juntos, movendo de lado a lado',
        'Punho fechado à altura do peito',
        'Duas mãos abertas tocando o peito',
        'Palmas juntas com dedos apontando para cima',
      ]),
      category: 'básico',
      difficulty: 'fácil',
    },
    {
      question: 'Como se faz o sinal de "Obrigado" em Libras?',
      image_url: '',
      correct_answer: 'Mão à altura do queixo, descendo até ao peito com movimento ondulado',
      options: JSON.stringify([
        'Mão à altura do queixo, descendo até ao peito com movimento ondulado',
        'Duas mãos juntas batendo no peito',
        'Mão aberta com palma virada para baixo, descendo',
        'Dois dedos levantados da mão em V',
      ]),
      category: 'básico',
      difficulty: 'fácil',
    },
    {
      question: 'Qual letra está representada bem no alfabeto de Libras?',
      image_url: '',
      correct_answer: 'Mão fechada com polegar ao lado, palma virada para frente',
      options: JSON.stringify([
        'Mão fechada com polegar ao lado, palma virada para frente',
        'Punho totalmente fechado',
        'Todos os dedos estendidos',
        'Apenas o indicador erguido',
      ]),
      category: 'alfabeto',
      difficulty: 'fácil',
    },
    {
      question: 'Como se faz o sinal de "Amor" em Libras?',
      image_url: '',
      correct_answer: 'Duas mãos em formato de coração ao peito, batendo levemente',
      options: JSON.stringify([
        'Duas mãos em formato de coração ao peito, batendo levemente',
        'Apontando com ambas as mãos para baixo',
        'Classificador de movimento contínuo',
        'Mãos fazendo círculos na altura do coração',
      ]),
      category: 'sentimentos',
      difficulty: 'médio',
    },
    {
      question: 'Qual é o sinal para "Aprender"?',
      image_url: '',
      correct_answer: 'Mão aberta tocando a testa e descendo para mão plana aberta',
      options: JSON.stringify([
        'Mão aberta tocando a testa e descendo para mão plana aberta',
        'Duas mãos movendo rapidamente para frente',
        'Punho tocando a boca repetidamente',
        'Dedos apontando para os olhos',
      ]),
      category: 'educação',
      difficulty: 'médio',
    },
    {
      question: 'Em Libras, como se expressam números?',
      image_url: '',
      correct_answer: 'Através de configurações de mão específicas e movimento',
      options: JSON.stringify([
        'Através de configurações de mão específicas e movimento',
        'Apenas com movimentos das mãos',
        'Com a boca e não com as mãos',
        'Escrevendo no ar com os dedos',
      ]),
      category: 'números',
      difficulty: 'médio',
    },
  ];

  const insert = db.prepare(
    'INSERT INTO quiz_questions (question, image_url, correct_answer, options, category, difficulty) VALUES (?, ?, ?, ?, ?, ?)'
  );

  questions.forEach((question) => {
    insert.run(question.question, question.image_url, question.correct_answer, question.options, question.category, question.difficulty);
  });
}

function sanitize(value) {
  return typeof value === 'string' ? value.replace(/<[^>]*>/g, '').trim() : '';
}

function validateEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function validatePassword(value) {
  return typeof value === 'string' && value.length >= 8 && value.length <= 72;
}

function validateName(value) {
  return typeof value === 'string' && value.length >= 2 && value.length <= 80;
}

function generateSalt() {
  return crypto.randomBytes(16).toString('hex');
}

function hashPassword(password, salt) {
  return crypto.pbkdf2Sync(password, salt, 100000, 64, 'sha512').toString('hex');
}

function verifyPassword(password, hash, salt) {
  const candidateHash = hashPassword(password, salt);
  return candidateHash.length === hash.length && crypto.timingSafeEqual(Buffer.from(candidateHash, 'hex'), Buffer.from(hash, 'hex'));
}

function createSession(userId, ip, userAgent) {
  const token = crypto.randomBytes(32).toString('hex');
  const now = Date.now();
  const expiresAt = now + SESSION_DURATION_MS;

  db.prepare(
    'INSERT INTO sessions (user_id, token, expires_at, created_at, last_seen_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(userId, token, expiresAt, now, now, ip, userAgent);

  return token;
}

function getSession(token) {
  if (!token || typeof token !== 'string') {
    return null;
  }
  return db
    .prepare(
      'SELECT s.token, s.expires_at, s.last_seen_at, u.id as user_id, u.name, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?'
    )
    .get(token);
}

function destroySession(token) {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

function getUserById(userId) {
  return db
    .prepare(
      'SELECT id, name, email, photo, banner, bio, xp, streak, friends, public_account as publicAccount, show_sources as showSources FROM users WHERE id = ?'
    )
    .get(userId);
}

function parseCookies(headerValue) {
  if (!headerValue || typeof headerValue !== 'string') {
    return {};
  }

  return headerValue.split(';').reduce((cookies, cookiePart) => {
    const [name, ...rest] = cookiePart.split('=');
    if (!name) return cookies;
    cookies[name.trim()] = decodeURIComponent(rest.join('=').trim());
    return cookies;
  }, {});
}

function authMiddleware(req, res, next) {
  const cookies = parseCookies(req.headers.cookie || '');
  const token = cookies.session_token;
  const session = getSession(token);

  if (!session || session.expires_at < Date.now()) {
    if (token && session) {
      destroySession(token);
    }
    logEvent('Unauthorized access or session expired', 'warn', req);
    return res.status(401).json({ error: 'Invalid or expired session.' });
  }

  db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE token = ?')
    .run(Date.now(), Date.now() + SESSION_DURATION_MS, token);

  req.session = session;
  req.auth = { userId: session.user_id, name: session.name, email: session.email };
  return next();
}

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=()');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' https:; connect-src 'self';"
  );
  return next();
}

function requestLogger(req, res, next) {
  logEvent(`Request ${req.method} ${req.path}`, 'info', req);
  return next();
}

function logEvent(event, severity = 'info', req = {}, extra = {}) {
  const ip = getClientIp(req);
  const source = req.path || 'server';
  const userId = extra.userId || null;
  const message = extra.message ? ` - ${extra.message}` : '';

  db.prepare('INSERT INTO logs (event, severity, source, user_id, ip) VALUES (?, ?, ?, ?, ?)')
    .run(event, severity, source, userId, ip);

  const line = `[${new Date().toISOString()}] ${severity.toUpperCase()} ${event} user=${userId || '-'} ip=${ip} path=${source}${message}\n`;
  fs.appendFile(LOG_PATH, line, (err) => {
    if (err) {
      console.error('Log write failed:', err.message);
    }
  });
  return true;
}
