// perfil.js COMPLETO

const photoInput = document.getElementById('photoInput');
const profilePreview = document.getElementById('profilePreview');
const bannerInput = document.getElementById('bannerInput');
const bannerPreview = document.getElementById('bannerPreview');
const bioInput = document.getElementById('bioInput');
const saveButton = document.getElementById('saveProfile');
const usernameText = document.getElementById('usernameText');
const userTag = document.querySelector('.username-id');
const xpValue = document.getElementById('xpValue');
const daysValue = document.getElementById('daysValue');
const friendsValue = document.getElementById('friendsValue');

let loggedUser = null;

async function fetchUser() {
  const response = await fetch('/api/me', {
    credentials: 'include',
  });

  if (!response.ok) {
    window.location.href = 'login.html';
    return null;
  }

  const result = await response.json();
  return result.user;
}

function applyProfileData(user) {
  usernameText.textContent = user.name;
  userTag.textContent = `@${user.email}`;
  bioInput.value = user.bio || '';
  xpValue.textContent = user.xp || 0;
  daysValue.textContent = user.streak || 0;
  friendsValue.textContent = user.friends || 0;
  document.getElementById('publicToggle').checked = Boolean(user.publicAccount);
  document.getElementById('sourcesToggle').checked = Boolean(user.showSources);

  if (user.photo) {
    profilePreview.src = user.photo;
    loggedUser.photo = user.photo;
  }

  if (user.banner) {
    bannerPreview.style.backgroundImage = `url(${user.banner})`;
    bannerPreview.style.backgroundSize = 'cover';
    bannerPreview.style.backgroundPosition = 'center';
    loggedUser.banner = user.banner;
  }
}

async function loadProfile() {
  loggedUser = await fetchUser();
  if (!loggedUser) return;
  applyProfileData(loggedUser);
}

loadProfile();

photoInput.addEventListener('change', () => {
  const file = photoInput.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function (e) {
    profilePreview.src = e.target.result;
    loggedUser.photo = e.target.result;
  };
  reader.readAsDataURL(file);
});

bannerInput.addEventListener('change', () => {
  const file = bannerInput.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function (e) {
    bannerPreview.style.backgroundImage = `url(${e.target.result})`;
    bannerPreview.style.backgroundSize = 'cover';
    bannerPreview.style.backgroundPosition = 'center';
    loggedUser.banner = e.target.result;
  };
  reader.readAsDataURL(file);
});

saveButton.addEventListener('click', async () => {
  if (!loggedUser) {
    alert('Não foi possível atualizar. Faça login novamente.');
    window.location.href = 'login.html';
    return;
  }

  loggedUser.bio = bioInput.value;
  loggedUser.publicAccount = document.getElementById('publicToggle').checked;
  loggedUser.showSources = document.getElementById('sourcesToggle').checked;

  try {
    const response = await fetch('/api/profile', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        bio: loggedUser.bio,
        photo: loggedUser.photo,
        banner: loggedUser.banner,
        publicAccount: loggedUser.publicAccount,
        showSources: loggedUser.showSources,
      }),
    });

    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.error || 'Falha ao atualizar o perfil.');
    }

    loggedUser = result.user;
    applyProfileData(loggedUser);
    alert('Perfil atualizado com sucesso!');
  } catch (error) {
    alert(error.message);
  }
});

async function logout() {
  try {
    await fetch('/api/logout', {
      method: 'POST',
      credentials: 'include',
    });
  } catch (error) {
    console.warn('Erro no logout:', error.message);
  }

  window.location.href = 'login.html';
}
