// 検証専用。本番には置かない。
// 値は返さず、kk4_guest が見えるかどうかの真偽だけを '*' 宛てに返す（どの親でも受け取れるようにするため）。
let visible = false;
try { visible = localStorage.getItem('kk4_guest') !== null; } catch {}
if (window.parent !== window) window.parent.postMessage({ kk: 'probe', visible }, '*');
