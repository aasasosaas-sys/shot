// 「アプリとして追加」。ブラウザの確認画面を出せるときは出し、出せないときは機種に合った手順を示す。
const button = document.getElementById('install'), help = document.getElementById('installHelp');
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

/** 手順の文章。uaはブラウザの種類を表す文字列。 */
export function installGuide(ua, touchMac = false) {
  const ios = /iPhone|iPad|iPod/.test(ua) || touchMac, android = /Android/.test(ua);
  const inApp = /Line\/|FBAN|FBAV|Instagram|Twitter|TikTok|musical_ly|; wv\)/.test(ua) || (ios && !/Safari\//.test(ua));
  if (inApp) return `アプリ内のブラウザでは追加できません。メニューから「${ios ? 'Safari' : 'Chrome'}で開く」を選び、そこでもう一度お試しください。`;
  if (ios) return '共有ボタン(四角から上向き矢印)を押し、「ホーム画面に追加」を選んでください。見当たらないときは一覧を下に送るか、Safariで開き直してください。';
  if (android) return 'ブラウザ右上のメニューから「ホーム画面に追加」または「アプリをインストール」を選んでください。シークレットタブでは追加できません。';
  return 'アドレスバー右端のインストールのボタンか、メニューの「アプリをインストール」を選んでください。ChromeかEdgeで使えます。';
}

export function setupInstall() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { /* 使えないブラウザでもゲームは動く */ });
  const update = () => { button.hidden = standalone(); if (button.hidden) help.textContent = ''; };
  addEventListener('appinstalled', () => { window.installPrompt = null; button.hidden = true; help.textContent = '追加しました。ホーム画面のアイコンから開けます。'; });
  button.onclick = async () => {
    const prompt = window.installPrompt;
    window.installPrompt = null; // 1回しか使えない
    if (prompt) { try { await prompt.prompt(); if ((await prompt.userChoice).outcome === 'accepted') return; } catch { /* 手順の案内に切り替える */ } }
    help.textContent = installGuide(navigator.userAgent, /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  };
  update();
}
