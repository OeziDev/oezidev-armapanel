/* ArmaPanel — animasyon anahtarı (sayfa çizilmeden önce çalışır).
   "Hareketi azalt" açık olan kullanıcıda animasyon hiç açılmaz.
   panel.js 2,5 sn içinde devralmazsa animasyon kendini kapatır; sayfa asla boş kalmaz. */
(function () {
  try {
    var html = document.documentElement;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    html.classList.add('anim');
    // Oturumdaki ilk panel sayfası: menü ve üst bar açılış animasyonu
    try { if (!sessionStorage.getItem('ap_shell')) html.classList.add('first'); } catch (e) { /* gizli mod */ }
    window.__animFailsafe = setTimeout(function () { html.classList.remove('anim'); }, 2500);
  } catch (e) { /* yok */ }
})();
