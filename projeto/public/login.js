// login.js COMPLETO

const loginBox = document.querySelector('.login-box');
const registerBox = document.querySelector('.register-box');

const showRegister = document.getElementById('showRegister');
const showLogin = document.getElementById('showLogin');

const registerForm = document.getElementById('registerForm');
const loginForm = document.getElementById('loginForm');

showRegister.addEventListener('click', () => {
  loginBox.classList.remove('active');
  registerBox.classList.add('active');
});

showLogin.addEventListener('click', () => {
  registerBox.classList.remove('active');
  loginBox.classList.add('active');
});

async function handleRegister(name, email, password) {
  const response = await fetch('/api/register', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ name, email, password }),
  });

  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.error || 'Falha no cadastro');
  }

  return result;
}

async function handleLogin(email, password) {
  const response = await fetch('/api/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ email, password }),
    credentials: 'include',
  });

  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.error || 'Falha no login');
  }

  return result;
}

registerForm.addEventListener('submit', async (e) => {
  e.preventDefault();

  const name = document.getElementById('registerName').value.trim();
  const email = document.getElementById('registerEmail').value.trim();
  const password = document.getElementById('registerPassword').value;

  try {
    await handleRegister(name, email, password);
    alert('Conta criada com sucesso! Faça login para continuar.');
    registerForm.reset();
    registerBox.classList.remove('active');
    loginBox.classList.add('active');
  } catch (error) {
    alert(error.message);
  }
});

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();

  const email = document.getElementById('loginEmail').value.trim();
  const password = document.getElementById('loginPassword').value;

  try {
    await handleLogin(email, password);
    alert('Login realizado com sucesso!');
    window.location.href = 'index.html';
  } catch (error) {
    alert(error.message);
  }
});