// どのブラウザで、どう開かれているか。設定の場所を案内するために使う。
const app = matchMedia('(display-mode: standalone)').matches; // 全画面にすると判定が変わるので、開いたときの状態を覚えておく
export const standalone = () => app || matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
export const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const browserName = (ua = navigator.userAgent) => (/SamsungBrowser/.test(ua) ? 'Galaxyのブラウザ' : /Firefox/.test(ua) ? 'Firefox' : /EdgA/.test(ua) ? 'Edge' : 'Chrome');

/** Androidで、サイトの権限を変える手順。アプリとして開いているとアドレスバーがないので、ブラウザ本体から進む。 */
export function settingSteps(item, { app, name }) {
  if (name !== 'Chrome') return [`Chromeでこのページを開く(${name}では使えないことがあります)`, 'Chromeのメニューからホーム画面に追加し直し、新しいアイコンから開く'];
  const main = ['ホーム画面に戻り、Chromeを開く', '右上の「︙」→「設定」→「サイトの設定」を開く', `「${item}」を開いてオンにする。下のブロック一覧に「${location.hostname}」があれば、押して許可にする`];
  return app ? [...main, 'このアプリを最近使ったアプリの一覧から消して、開き直す'] : [...main.slice(1), 'ページを開き直す。LINEなどのアプリ内で開いているときは、Chromeで開く'];
}
