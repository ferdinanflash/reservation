/*
 * 3475 SOURCE OWNERSHIP
 * Copyright (c) 2026 Ferdinan | https://3475.web.id
 * Proprietary source code. All rights reserved. Unauthorized reuse is prohibited.
 */
/* SvS Minister opening animation
 * Overlay-only: tidak mengubah ukuran, posisi, atau tata letak halaman utama.
 * Durasi total 2.5 detik dan selalu tampil setiap kali halaman di-refresh/dibuka.
 */
(function () {
    'use strict';

    function initOpening() {
        var intro = document.getElementById('svs-opening');
        if (!intro) {
            document.body.classList.add('intro-complete');
            document.dispatchEvent(new CustomEvent('svs-intro-complete'));
            return;
        }

        // Failsafe: sama seperti tema-tema lain, intro hanya memakai
        // overlay/CSS animation. Asset video Blue Fire hanya dipakai
        // oleh banner utama, bukan oleh intro.
        window.setTimeout(function () {
            intro.classList.add('is-finished');
            intro.style.opacity = '0';
            intro.style.visibility = 'hidden';
            intro.style.pointerEvents = 'none';
            // Mulai animasi tombol dan pemuatan video tema aktif setelah intro selesai.
            document.body.classList.add('intro-complete');
            document.dispatchEvent(new CustomEvent('svs-intro-complete'));
        }, 2500);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initOpening, { once: true });
    } else {
        initOpening();
    }
})();
