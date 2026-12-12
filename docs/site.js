const galleryImage = document.querySelector('#gallery-image');
const galleryLink = document.querySelector('#gallery-link');
const galleryFullsize = document.querySelector('#gallery-fullsize');
const galleryTitle = document.querySelector('#gallery-title');
const galleryCaption = document.querySelector('#gallery-caption');
const galleryButtons = document.querySelectorAll('.gallery-tab');

for (const button of galleryButtons) {
  button.addEventListener('click', () => {
    const imagePath = `assets/${button.dataset.image}`;
    galleryImage.src = imagePath;
    galleryImage.alt = button.dataset.alt;
    galleryLink.href = imagePath;
    galleryFullsize.href = imagePath;
    galleryTitle.textContent = button.dataset.title;
    galleryCaption.textContent = button.dataset.caption;
    for (const other of galleryButtons) {
      const selected = other === button;
      other.classList.toggle('active', selected);
      other.setAttribute('aria-pressed', String(selected));
    }
  });
}

async function updateDownloads() {
  const status = document.querySelector('#release-status');
  try {
    const response = await fetch('https://api.github.com/repos/EFlynn7778/AlphaTurn/releases/latest');
    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`);
    const release = await response.json();
    const setup = release.assets?.find((asset) =>
      /^AlphaTurn-Setup-[\d.]+\.exe$/.test(asset.name)
    );
    const portable = release.assets?.find((asset) =>
      /^AlphaTurn-Portable-[\d.]+\.exe$/.test(asset.name)
    );
    const officialAsset = (asset) =>
      asset?.state === 'uploaded' &&
      asset.browser_download_url?.startsWith(
        'https://github.com/EFlynn7778/AlphaTurn/releases/download/'
      );
    if (!officialAsset(setup) || !officialAsset(portable)) {
      throw new Error('The latest release does not have both Windows downloads');
    }
    document.querySelector('[data-download="setup"]').href = setup.browser_download_url;
    document.querySelector('[data-download="portable"]').href = portable.browser_download_url;
    status.textContent = `${release.tag_name} · Windows 64-bit`;
  } catch (error) {
    console.warn('Could not refresh AlphaTurn download links:', error);
    status.textContent = 'Version 1.0.5 links shown. Check Releases for the latest version.';
  }
}

void updateDownloads();
