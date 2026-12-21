/* =========================================================
   PUBLIC TOPBAR — shared by every public page
   Markup: views/partials/public-topbar.ejs
   Styles: /css/public-topbar.css
   ========================================================= */

/* Mobile / tablet hamburger menu */
(function () {
    var toggle = document.querySelector('.mobile-menu-toggle');
    var mobileMenu = document.querySelector('.mobile-menu');
    var competitionToggle = document.querySelector('.mobile-menu-competition-toggle');
    var subMenu = document.querySelector('.mobile-submenu');
    if (!toggle || !mobileMenu) return;
    var EN = document.documentElement.lang === 'en' || !!document.querySelector('.topbar.is-en');

    function closeMobileMenu() {
        toggle.classList.remove('is-open');
        toggle.setAttribute('aria-expanded', 'false');
        toggle.setAttribute('aria-label', EN ? 'Open menu' : 'เปิดเมนู');
        mobileMenu.classList.remove('is-open');
        mobileMenu.setAttribute('aria-hidden', 'true');
    }

    toggle.addEventListener('click', function (e) {
        e.stopPropagation();
        var isOpen = mobileMenu.classList.toggle('is-open');
        toggle.classList.toggle('is-open', isOpen);
        toggle.setAttribute('aria-expanded', String(isOpen));
        toggle.setAttribute('aria-label', isOpen ? (EN ? 'Close menu' : 'ปิดเมนู') : (EN ? 'Open menu' : 'เปิดเมนู'));
        mobileMenu.setAttribute('aria-hidden', String(!isOpen));
    });

    if (competitionToggle && subMenu) {
        competitionToggle.addEventListener('click', function () {
            var isOpen = subMenu.classList.toggle('is-open');
            competitionToggle.classList.toggle('is-open', isOpen);
            competitionToggle.setAttribute('aria-expanded', String(isOpen));
        });
    }

    mobileMenu.querySelectorAll('a').forEach(function (link) {
        link.addEventListener('click', closeMobileMenu);
    });

    document.addEventListener('click', function (e) {
        if (!mobileMenu.contains(e.target) && !toggle.contains(e.target)) closeMobileMenu();
    });

    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') closeMobileMenu();
    });

    window.addEventListener('resize', function () {
        if (getComputedStyle(toggle).display === 'none') closeMobileMenu(); // desktop menu is showing (1150px, or 1320px with the TH / EN switch)
    });
})();

/* Desktop dropdown (hover with small delay, click also works) */
document.querySelectorAll('.topbar .dropdown').forEach(function (dd) {
    var menu = dd.querySelector('.dropdown-menu');
    var btn = dd.querySelector('button');
    var timer;

    function show() { clearTimeout(timer); menu.style.display = 'block'; }
    function hideSoon() { timer = setTimeout(function () { menu.style.display = 'none'; }, 200); }

    dd.addEventListener('mouseenter', show);
    dd.addEventListener('mouseleave', hideSoon);
    btn.addEventListener('click', function () {
        menu.style.display = menu.style.display === 'block' ? 'none' : 'block';
    });
});

/* Adds .scrolled once the page moves (the home page uses it to turn the
   transparent topbar solid; other pages ignore it) */
(function () {
    var topbar = document.querySelector('.topbar');
    if (!topbar) return;
    function update() { topbar.classList.toggle('scrolled', window.scrollY > 10); }
    window.addEventListener('scroll', update, { passive: true });
    update();
})();

/* Account menu (logged-in applicant): avatar button opens the dropdown card.
   Closes on outside click, Esc (focus goes back to the button) and when a link is used. */
(function () {
    var btn = document.querySelector('.acct-trigger');
    var panel = document.getElementById('acctPanel');
    if (!btn || !panel) return;

    function open() {
        panel.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
    }
    function close(focusBtn) {
        if (panel.hidden) return;
        panel.hidden = true;
        btn.setAttribute('aria-expanded', 'false');
        if (focusBtn) btn.focus();
    }

    btn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (panel.hidden) open(); else close(false);
    });
    document.addEventListener('click', function (e) {
        if (!panel.contains(e.target) && !btn.contains(e.target)) close(false);
    });
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') close(true);
    });
    panel.querySelectorAll('a').forEach(function (a) {
        a.addEventListener('click', function () { close(false); });
    });
})();
