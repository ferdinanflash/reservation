/*
 * 3475 SOURCE OWNERSHIP
 * Copyright (c) 2026 Ferdinan | https://3475.web.id
 * Proprietary source code. All rights reserved. Unauthorized reuse is prohibited.
 */
// Animasi bara api oranye untuk banner "3475" — menggantikan gambar statis.
// Selama musim Halloween, banner otomatis berganti ke tema labu/jack-o'-lantern.
// Selama musim Natal (1-30 Desember setiap tahun), banner otomatis berganti
// ke tema Natal (lihat SEASONS di bawah). Selama musim Valentine (1-14 Februari)
// banner berganti ke tema Valentine. Selama Tahun Baru Imlek (tanggalnya
// berbeda tiap tahun, lihat CNY_DATES di bawah) banner berganti ke tema Imlek;
// tema Imlek diprioritaskan di atas Valentine sehingga durasinya tidak
// pernah bentrok. Selama Mid-Autumn Festival (19 - 27 September setiap tahun)
// banner berganti ke tema Mid-Autumn. Tema Idul Fitri ('eid') TIDAK pernah aktif otomatis: hanya
// muncul kalau Presiden memilihnya manual di Theme Switcher. Presiden (admin) juga bisa memaksa
// tema tertentu lewat menu "Theme Switcher" di panel president — lihat
// window.SVSSeasonalTheme di paling bawah file ini.
(function () {

	// ============ TOGGLE MUSIMAN OTOMATIS ============
	// Rentang tanggal (inklusif) untuk tiap tema musiman, tahun berapa pun.
	// Bulan pakai indeks 0 (Januari=0 ... Desember=11), sesuai Date JS.
	const SEASONS = {
		halloween: { startMonth: 9, startDay: 1, endMonth: 10, endDay: 2 },   // 1 Okt - 2 Nov
		christmas: { startMonth: 11, startDay: 1, endMonth: 11, endDay: 30 }, // 1 - 30 Des
		thanksgiving: { startMonth: 10, startDay: 3, endMonth: 10, endDay: 30 }, // 3 - 30 Nov
		valentine: { startMonth: 1, startDay: 1, endMonth: 1, endDay: 14 },   // 1 - 14 Feb
		midautumn: { startMonth: 8, startDay: 19, endMonth: 8, endDay: 27 }   // 19 - 27 Sep
	};

	// Tahun Baru Imlek mengikuti kalender lunar, jadi tanggalnya BERBEDA tiap
	// tahun dan didaftar per tahun (inklusif). Tahun yang tidak terdaftar = tema
	// Imlek tidak aktif otomatis (Valentine tampil penuh 1 - 14 Feb).
	// Tema Imlek DIPRIORITASKAN di atas Valentine (lihat computeActiveTheme),
	// jadi pada hari-hari yang beririsan Valentine otomatis mengalah dan tidak
	// pernah bentrok. Contoh 2027: Imlek jatuh 6 Feb 2027, banner Imlek tampil
	// 6 - 13 Feb, Valentine tampil 1 - 5 Feb lalu kembali pada 14 Feb.
	// Untuk tahun berikutnya cukup tambah satu baris (bulan indeks 0: Jan=0, Feb=1).
	// KEEP IN SYNC dengan skrip inline di awal <body> pada index.html.
	const CNY_DATES = {
		2027: { startMonth: 1, startDay: 6, endMonth: 1, endDay: 13 }         // 6 - 13 Feb 2027
	};

	// Override manual dari President sekarang disimpan di DATABASE (tabel
	// `theme_settings`, baris id='main') supaya berlaku untuk SEMUA pengguna,
	// bukan hanya browser President. localStorage di bawah hanya berfungsi
	// sebagai CACHE dari nilai terakhir di server (biar banner langsung benar
	// saat halaman dibuka, tanpa menunggu jaringan). Untuk testing lokal lewat
	// console browser (hanya di browser itu, akan tertimpa nilai server):
	//   localStorage.setItem('svs_theme_override', 'halloween')  -> paksa Halloween
	//   localStorage.setItem('svs_theme_override', 'christmas')  -> paksa Natal
	//   localStorage.setItem('svs_theme_override', 'valentine')  -> paksa Valentine
	//   localStorage.setItem('svs_theme_override', 'cny')        -> paksa Tahun Baru Imlek
	//   localStorage.setItem('svs_theme_override', 'midautumn')  -> paksa Mid-Autumn Festival
	//   localStorage.setItem('svs_theme_override', 'eid')        -> paksa Idul Fitri (hanya bisa manual)
	//   localStorage.setItem('svs_theme_override', 'thanksgiving') -> paksa Thanksgiving (otomatis 3 - 30 Nov)
	//   localStorage.setItem('svs_theme_override', 'none')       -> paksa banner api biasa
	//   localStorage.removeItem('svs_theme_override')            -> ikut tanggal asli (Auto)
	const OVERRIDE_KEY = 'svs_theme_override';
	const VALID_THEMES = ['halloween', 'christmas', 'valentine', 'cny', 'eid', 'midautumn', 'bluefire', 'thanksgiving', 'newyear', 'none'];

	// Kunci lama (per-musim on/off) tetap didukung untuk kompatibilitas
	// mundur, tapi override terpadu di atas selalu diprioritaskan.
	const LEGACY_KEYS = { halloween: 'svs_halloween_override', christmas: 'svs_christmas_override' };

	// Tahun Baru 2027: 31 Des 2026 - 7 Jan 2027 (videonya bertuliskan 2027,
	// jadi sengaja dikunci ke tahun itu). KEEP IN SYNC dengan index.html.
	function isInNewYear(d) {
		const y = d.getFullYear(), m = d.getMonth(), day = d.getDate();
		return (y === 2026 && m === 11 && day === 31) || (y === 2027 && m === 0 && day <= 7);
	}

	function getOverride() {
		try {
			const v = localStorage.getItem(OVERRIDE_KEY);
			return VALID_THEMES.includes(v) ? v : null;
		} catch (e) { return null; }
	}

	function setOverride(value) {
		try {
			if (!value || value === 'auto') {
				localStorage.removeItem(OVERRIDE_KEY);
			} else if (VALID_THEMES.includes(value)) {
				localStorage.setItem(OVERRIDE_KEY, value);
			}
		} catch (e) { /* localStorage unavailable, ignore */ }
	}

	function isInSeason(date, season) {
		const month = date.getMonth();
		const day = date.getDate();
		const afterStart = (month > season.startMonth) ||
			(month === season.startMonth && day >= season.startDay);
		const beforeEnd = (month < season.endMonth) ||
			(month === season.endMonth && day <= season.endDay);
		return afterStart && beforeEnd;
	}

	// Apakah tanggal ini termasuk rentang Imlek pada tahun tersebut?
	function isInCny(date) {
		const range = CNY_DATES[date.getFullYear()];
		return !!range && isInSeason(date, range);
	}

	function legacyOverride(theme) {
		try {
			return localStorage.getItem(LEGACY_KEYS[theme]);
		} catch (e) { return null; }
	}

	// Menentukan tema yang aktif sekarang: override terpadu > override lama
	// (per tema) > deteksi otomatis berdasarkan tanggal.
	function computeActiveTheme(date) {
		const override = getOverride();
		if (override) return override;

		const d = date || new Date();

		if (isInNewYear(d)) return 'newyear';

		if (legacyOverride('halloween') === 'off') { /* dipaksa mati, lewati */ }
		else if (legacyOverride('halloween') === 'on' || isInSeason(d, SEASONS.halloween)) return 'halloween';

		if (legacyOverride('christmas') === 'off') { /* dipaksa mati, lewati */ }
		else if (legacyOverride('christmas') === 'on' || isInSeason(d, SEASONS.christmas)) return 'christmas';

		// Thanksgiving: 3 - 30 November (setelah Halloween berakhir 2 Nov, sebelum Natal 1 Des).
		if (isInSeason(d, SEASONS.thanksgiving)) return 'thanksgiving';

		// Mid-Autumn: 19 - 27 September (tidak beririsan dengan tema lain).
		if (isInSeason(d, SEASONS.midautumn)) return 'midautumn';

		// CATATAN: tema Idul Fitri ('eid') sengaja TIDAK dicek di sini. Ia tidak
		// punya rentang tanggal otomatis; hanya aktif lewat override manual di atas.

		// Imlek dicek SEBELUM Valentine: pada hari yang beririsan Imlek menang,
		// jadi kedua tema tidak pernah tampil/bentrok bersamaan.
		if (isInCny(d)) return 'cny';

		if (isInSeason(d, SEASONS.valentine)) return 'valentine';

		return 'none';
	}

	let currentContainer = null;
	let onThemeChangeCb = null;

	// ============ CADANGAN JIKA GAMBAR BANNER GAGAL DIMUAT ============
	// Tiap tema punya gambar banner sendiri. Kalau gambar tema yang AKTIF gagal
	// dimuat (file belum diupload, offline, dsb.), #fire-banner diberi class
	// 'art-failed' dan CSS memunculkan kembali angka api animasi yang lama,
	// supaya banner tidak kosong. Gambar tiap tema hanya dicek saat tema itu aktif.
	const ART_FILES = {
		none: 'default-banner-v2.jpg',
		christmas: '1794859218311.jpg',
		valentine: 'valentine-banner-v1.jpg',
		cny: 'cny-banner-v1.jpg',
		eid: 'eid-banner-v1.jpg',
		midautumn: 'midautumn-banner-v1.jpg',
		bluefire: 'bluefire-banner-v1.png',
		thanksgiving: 'thanksgiving-banner-v1.jpg',
		halloween: 'halloween-banner-v2.jpg',
		newyear: 'newyear-banner-v1.jpg'
	};
	const artState = {}; // tema -> 'loading' | 'ok' | 'failed'

	// Posisi dekorasi musiman disimpan sebagai data, bukan elemen HTML.
	// Hanya dekorasi untuk tema yang sedang aktif yang dibuat ke DOM.
	const SEASONAL_DECORATIONS = {"halloween":[["halloween-glow-spot",{"left":"74.0%","top":"41.2%","width":"3.4%","height":"6.6%","animation-delay":"0.2s"}],["halloween-glow-spot",{"left":"80.7%","top":"28.9%","width":"3.0%","height":"5.8%","animation-delay":"1.4s"}],["halloween-glow-spot",{"left":"83.8%","top":"29.6%","width":"2.6%","height":"5.2%","animation-delay":"0.9s"}],["halloween-glow-spot",{"left":"87.5%","top":"42.5%","width":"3.4%","height":"6.6%","animation-delay":"1.8s"}],["halloween-glow-spot",{"left":"10.8%","top":"61.1%","width":"6.0%","height":"10.8%","animation-delay":"0.4s"}],["halloween-glow-spot",{"left":"8.4%","top":"71.4%","width":"6.0%","height":"10.8%","animation-delay":"1.1s"}],["halloween-glow-spot",{"left":"16.0%","top":"68.6%","width":"6.0%","height":"10.8%","animation-delay":"1.8s"}],["halloween-glow-spot",{"left":"22.1%","top":"75.5%","width":"5.0%","height":"9.0%","animation-delay":"0.7s"}],["halloween-glow-spot",{"left":"3.8%","top":"83.1%","width":"6.0%","height":"10.8%","animation-delay":"1.5s"}],["halloween-glow-spot",{"left":"14.5%","top":"83.8%","width":"7.0%","height":"12.5%","animation-delay":"0.1s"}],["halloween-glow-spot",{"left":"25.9%","top":"84.5%","width":"5.5%","height":"10.0%","animation-delay":"1.3s"}],["halloween-glow-spot",{"left":"33.6%","top":"83.5%","width":"5.0%","height":"9.0%","animation-delay":"0.6s"}],["halloween-bat halloween-bat1",{"aria-hidden":"true","top":"14%","animation-duration":"11s","animation-delay":"0s"}],["halloween-bat halloween-bat2",{"aria-hidden":"true","top":"9%","animation-duration":"14s","animation-delay":"3.5s"}],["halloween-bat halloween-bat3",{"aria-hidden":"true","top":"20%","animation-duration":"16s","animation-delay":"6s"}],["halloween-fog",{}],["halloween-fog halloween-fog2",{}],["halloween-lightning",{}]],"christmas":[["christmas-glow-spot",{"left":"40.2%","top":"6.7%","animation-delay":"0.2s","animation-duration":"2.2s"}],["christmas-glow-spot",{"left":"64.5%","top":"10.5%","animation-delay":"0.9s","animation-duration":"2.6s"}],["christmas-glow-spot",{"left":"73.9%","top":"18.0%","animation-delay":"1.4s","animation-duration":"2.0s"}],["christmas-glow-spot",{"left":"22.6%","top":"31.2%","animation-delay":"0.5s","animation-duration":"2.4s"}],["christmas-glow-spot",{"left":"36.4%","top":"31.2%","animation-delay":"1.1s","animation-duration":"2.8s"}],["christmas-glow-spot",{"left":"52.6%","top":"45.0%","animation-delay":"1.8s","animation-duration":"2.1s"}],["christmas-glow-spot",{"left":"11.3%","top":"48.6%","animation-delay":"0.7s","animation-duration":"2.5s"}],["christmas-glow-spot",{"left":"81.4%","top":"47.9%","animation-delay":"1.5s","animation-duration":"2.3s"}],["christmas-glow-spot",{"left":"35.7%","top":"63.9%","animation-delay":"0.3s","animation-duration":"2.7s"}],["christmas-glow-spot",{"left":"63.7%","top":"64.5%","animation-delay":"1.2s","animation-duration":"2.2s"}]],"valentine":[["valentine-glow-spot",{"left":"23.9%","top":"8.9%","animation-delay":"0.2s","animation-duration":"2.2s"}],["valentine-glow-spot",{"left":"74.4%","top":"8.3%","animation-delay":"0.9s","animation-duration":"2.6s"}],["valentine-glow-spot",{"left":"25.5%","top":"20.2%","animation-delay":"1.4s","animation-duration":"2.0s"}],["valentine-glow-spot",{"left":"75.5%","top":"20.2%","animation-delay":"0.5s","animation-duration":"2.4s"}],["valentine-glow-spot",{"left":"58.2%","top":"25.5%","animation-delay":"1.1s","animation-duration":"2.8s"}],["valentine-glow-spot",{"left":"50.0%","top":"41.5%","animation-delay":"1.8s","animation-duration":"2.1s"}],["valentine-glow-spot",{"left":"0.4%","top":"14.5%","animation-delay":"0.7s","animation-duration":"2.5s"}],["valentine-glow-spot",{"left":"5.0%","top":"13.2%","animation-delay":"1.5s","animation-duration":"2.3s"}],["valentine-glow-spot",{"left":"9.1%","top":"9.8%","animation-delay":"0.3s","animation-duration":"2.7s"}],["valentine-glow-spot",{"left":"15.4%","top":"0.5%","animation-delay":"1.2s","animation-duration":"2.2s"}],["valentine-glow-spot",{"left":"92.7%","top":"11.5%","animation-delay":"0.6s","animation-duration":"2.6s"}],["valentine-glow-spot",{"left":"97.3%","top":"13.5%","animation-delay":"1.7s","animation-duration":"2.0s"}],["valentine-glow-spot",{"left":"2.1%","top":"83.8%","animation-delay":"0.4s","animation-duration":"2.4s"}],["valentine-glow-spot",{"left":"9.0%","top":"87.7%","animation-delay":"1.0s","animation-duration":"2.8s"}],["valentine-glow-spot",{"left":"14.1%","top":"89.6%","animation-delay":"1.9s","animation-duration":"2.1s"}],["valentine-glow-spot",{"left":"85.3%","top":"90.0%","animation-delay":"0.8s","animation-duration":"2.5s"}],["valentine-glow-spot",{"left":"90.4%","top":"88.3%","animation-delay":"1.3s","animation-duration":"2.3s"}],["valentine-glow-spot",{"left":"96.8%","top":"84.4%","animation-delay":"0.1s","animation-duration":"2.7s"}]],"cny":[["cny-glow-spot",{"left":"27.6%","top":"24.7%","animation-delay":"0.2s","animation-duration":"2.2s"}],["cny-glow-spot",{"left":"69.6%","top":"16.0%","animation-delay":"0.9s","animation-duration":"2.6s"}],["cny-glow-spot",{"left":"32.7%","top":"28.0%","animation-delay":"1.4s","animation-duration":"2.0s"}],["cny-glow-spot",{"left":"77.0%","top":"62.0%","animation-delay":"0.5s","animation-duration":"2.4s"}],["cny-glow-spot",{"left":"19.0%","top":"57.3%","animation-delay":"1.1s","animation-duration":"2.8s"}],["cny-glow-spot",{"left":"75.6%","top":"74.6%","animation-delay":"1.8s","animation-duration":"2.1s"}],["cny-glow-spot",{"left":"82.1%","top":"39.0%","animation-delay":"0.7s","animation-duration":"2.5s"}],["cny-glow-spot",{"left":"37.8%","top":"8.5%","animation-delay":"1.5s","animation-duration":"2.3s"}],["cny-glow-spot",{"left":"56.3%","top":"6.5%","animation-delay":"0.3s","animation-duration":"2.7s"}],["cny-glow-spot",{"left":"37.6%","top":"91.0%","animation-delay":"1.2s","animation-duration":"2.2s"}],["cny-glow-spot",{"left":"39.2%","top":"18.9%","animation-delay":"0.6s","animation-duration":"2.6s"}],["cny-glow-spot",{"left":"67.2%","top":"26.7%","animation-delay":"1.7s","animation-duration":"2.0s"}],["cny-glow-spot",{"left":"61.3%","top":"64.1%","animation-delay":"0.4s","animation-duration":"2.4s"}],["cny-glow-spot",{"left":"38.7%","top":"65.8%","animation-delay":"1.0s","animation-duration":"2.8s"}],["cny-glow-spot",{"left":"33.2%","top":"9.8%","animation-delay":"1.9s","animation-duration":"2.1s"}],["cny-glow-spot",{"left":"59.3%","top":"93.5%","animation-delay":"0.8s","animation-duration":"2.5s"}],["cny-lantern-glow",{"left":"22.9%","top":"48.4%","animation-delay":"0.0s","animation-duration":"3.1s"}],["cny-lantern-glow",{"left":"22.9%","top":"66.4%","animation-delay":"1.1s","animation-duration":"3.4s"}],["cny-lantern-glow",{"left":"77.9%","top":"47.9%","animation-delay":"0.6s","animation-duration":"3.2s"}]],"eid":[["eid-glow-spot",{"left":"37.8%","top":"17.6%","animation-delay":"0.2s","animation-duration":"2.2s"}],["eid-glow-spot",{"left":"59.6%","top":"12.8%","animation-delay":"0.9s","animation-duration":"2.6s"}],["eid-glow-spot",{"left":"62.7%","top":"24.7%","animation-delay":"1.4s","animation-duration":"2.0s"}],["eid-glow-spot",{"left":"52.0%","top":"12.8%","animation-delay":"0.5s","animation-duration":"2.4s"}],["eid-glow-spot",{"left":"41.3%","top":"12.0%","animation-delay":"1.1s","animation-duration":"2.8s"}],["eid-glow-spot",{"left":"65.6%","top":"8.6%","animation-delay":"1.8s","animation-duration":"2.1s"}],["eid-glow-spot",{"left":"75.2%","top":"11.7%","animation-delay":"0.7s","animation-duration":"2.5s"}],["eid-glow-spot",{"left":"9.6%","top":"31.5%","animation-delay":"1.5s","animation-duration":"2.3s"}],["eid-glow-spot",{"left":"75.4%","top":"84.6%","animation-delay":"0.3s","animation-duration":"2.7s"}],["eid-glow-spot",{"left":"68.0%","top":"74.2%","animation-delay":"1.2s","animation-duration":"2.2s"}],["eid-glow-spot",{"left":"50.2%","top":"19.5%","animation-delay":"0.6s","animation-duration":"2.6s"}],["eid-glow-spot",{"left":"34.9%","top":"8.9%","animation-delay":"1.7s","animation-duration":"2.0s"}],["eid-glow-spot",{"left":"24.0%","top":"81.8%","animation-delay":"0.4s","animation-duration":"2.4s"}],["eid-glow-spot",{"left":"73.1%","top":"50.1%","animation-delay":"1.0s","animation-duration":"2.8s"}],["eid-lantern-glow",{"left":"13.1%","top":"24.7%","animation-delay":"0.0s","animation-duration":"3.1s"}],["eid-lantern-glow",{"left":"6.7%","top":"41.7%","animation-delay":"1.1s","animation-duration":"3.4s"}],["eid-lantern-glow",{"left":"86.7%","top":"24.7%","animation-delay":"0.6s","animation-duration":"3.2s"}],["eid-lantern-glow",{"left":"92.9%","top":"41.9%","animation-delay":"1.6s","animation-duration":"3.3s"}]],"midautumn":[["midautumn-moon-glow",{"left":"49.8%","top":"30.2%"}],["midautumn-glow-spot",{"left":"21.8%","top":"11.7%","animation-delay":"0.2s","animation-duration":"2.2s"}],["midautumn-glow-spot",{"left":"30.5%","top":"21.5%","animation-delay":"0.9s","animation-duration":"2.6s"}],["midautumn-glow-spot",{"left":"13.8%","top":"29.3%","animation-delay":"1.4s","animation-duration":"2.0s"}],["midautumn-glow-spot",{"left":"75.2%","top":"15.6%","animation-delay":"0.5s","animation-duration":"2.4s"}],["midautumn-glow-spot",{"left":"69.4%","top":"23.4%","animation-delay":"1.1s","animation-duration":"2.8s"}],["midautumn-glow-spot",{"left":"86.1%","top":"26.0%","animation-delay":"1.8s","animation-duration":"2.1s"}],["midautumn-glow-spot",{"left":"18.2%","top":"24.0%","animation-delay":"0.7s","animation-duration":"2.5s"}],["midautumn-glow-spot",{"left":"35.2%","top":"65.8%","animation-delay":"1.5s","animation-duration":"2.3s"}],["midautumn-glow-spot",{"left":"76.0%","top":"72.0%","animation-delay":"0.3s","animation-duration":"2.7s"}],["midautumn-lantern-glow",{"left":"11.6%","top":"4.2%","animation-delay":"0.0s","animation-duration":"3.1s"}],["midautumn-lantern-glow",{"left":"28.0%","top":"4.6%","animation-delay":"1.1s","animation-duration":"3.4s"}],["midautumn-lantern-glow",{"left":"9.1%","top":"16.3%","animation-delay":"0.6s","animation-duration":"3.2s"}],["midautumn-lantern-glow",{"left":"72.9%","top":"2.6%","animation-delay":"1.6s","animation-duration":"3.3s"}],["midautumn-lantern-glow",{"left":"88.8%","top":"8.1%","animation-delay":"0.3s","animation-duration":"3.5s"}],["midautumn-lantern-glow",{"left":"81.8%","top":"10.4%","animation-delay":"1.3s","animation-duration":"3.0s"}],["midautumn-lantern-glow",{"left":"83.7%","top":"19.3%","animation-delay":"0.8s","animation-duration":"3.4s"}],["midautumn-lantern-glow",{"left":"91.9%","top":"23.7%","animation-delay":"1.9s","animation-duration":"3.2s"}],["midautumn-lantern-glow",{"left":"3.8%","top":"41.0%","animation-delay":"0.4s","animation-duration":"3.3s"}],["midautumn-lantern-glow",{"left":"7.1%","top":"49.2%","animation-delay":"1.2s","animation-duration":"3.1s"}],["midautumn-lantern-glow",{"left":"2.0%","top":"52.7%","animation-delay":"0.9s","animation-duration":"3.5s"}],["midautumn-lantern-glow",{"left":"92.7%","top":"41.0%","animation-delay":"1.7s","animation-duration":"3.2s"}],["midautumn-lantern-glow",{"left":"97.2%","top":"54.0%","animation-delay":"0.2s","animation-duration":"3.4s"}],["midautumn-lantern-glow",{"left":"2.2%","top":"74.9%","animation-delay":"1.0s","animation-duration":"3.3s"}],["midautumn-lantern-glow",{"left":"7.6%","top":"82.0%","animation-delay":"1.5s","animation-duration":"3.1s"}],["midautumn-lantern-glow",{"left":"11.3%","top":"89.8%","animation-delay":"0.5s","animation-duration":"3.4s"}],["midautumn-lantern-glow",{"left":"96.3%","top":"82.7%","animation-delay":"1.8s","animation-duration":"3.2s"}],["midautumn-lantern-glow",{"left":"88.7%","top":"89.8%","animation-delay":"0.7s","animation-duration":"3.3s"}]]};

	// Siluet kelelawar (SVG inline, tanpa file gambar). Sayap kiri/kanan adalah
	// grup terpisah supaya bisa dikepakkan lewat CSS (.bat-wing-l / .bat-wing-r).
	const HALLOWEEN_BAT_SVG =
		'<svg viewBox="0 0 64 32" xmlns="http://www.w3.org/2000/svg" focusable="false" aria-hidden="true">' +
		'<g class="bat-wing-l"><path d="M30 14C23 7 12 4 2 8Q6 10 8 15Q11 12 15 19Q18 16 22 22Q26 18 30 20Z"/></g>' +
		'<g class="bat-wing-r"><path d="M34 14C41 7 52 4 62 8Q58 10 56 15Q53 12 49 19Q46 16 42 22Q38 18 34 20Z"/></g>' +
		'<ellipse cx="32" cy="17" rx="4" ry="6"/><circle cx="32" cy="11" r="3.6"/>' +
		'<path d="M29.3 9.5L28.4 4L31.6 8ZM34.7 9.5L35.6 4L32.4 8Z"/>' +
		'<circle class="bat-eye" cx="30.8" cy="11" r=".8"/><circle class="bat-eye" cx="33.2" cy="11" r=".8"/>' +
		'</svg>';

	function renderSeasonalDecorations(container, theme) {
		const layers = container.querySelectorAll('.seasonal-decor-layer');
		layers.forEach(layer => {
			layer.replaceChildren();
			layer.removeAttribute('data-rendered-theme');
		});

		// Halloween now uses a video banner, so its old image-pinned decorations are skipped.
		const entries = (theme === 'halloween' || theme === 'christmas') ? null : SEASONAL_DECORATIONS[theme];
		if (!entries) return;

		const layer = container.querySelector(
			theme === 'halloween'
				? '.halloween-decor-layer'
				: '.' + theme + '-art .seasonal-decor-layer'
		);
		if (!layer) return;

		const fragment = document.createDocumentFragment();
		// Halloween: the glow spots are pinned to the illustration itself (windows,
		// jack-o'-lantern faces), so they live in a frame that has the same
		// geometry/Ken Burns motion as .halloween-art instead of the raw container.
		let spotFrame = null;
		entries.forEach(([className, props]) => {
			const tag = className.includes('halloween-bat') ? 'span' : 'div';
			const el = document.createElement(tag);
			el.className = 'seasonal-generated ' + className;

			if (props.left) el.style.setProperty('--season-x', props.left);
			if (props.top) el.style.setProperty('--season-y', props.top);
			if (props['animation-delay']) el.style.setProperty('--season-delay', props['animation-delay']);
			if (props['animation-duration']) el.style.setProperty('--season-duration', props['animation-duration']);
			if (props.width) el.style.setProperty('--season-width', props.width);
			if (props.height) el.style.setProperty('--season-height', props.height);
			if (props.text) el.textContent = props.text;
			if (className.indexOf('halloween-bat') !== -1) el.innerHTML = HALLOWEEN_BAT_SVG;
			if (props['aria-hidden']) el.setAttribute('aria-hidden', props['aria-hidden']);

			if (theme === 'halloween' && className.indexOf('halloween-glow-spot') === 0) {
				if (!spotFrame) {
					const wrap = document.createElement('div');
					wrap.className = 'halloween-spot-layer';
					spotFrame = document.createElement('div');
					spotFrame.className = 'halloween-spot-frame';
					wrap.appendChild(spotFrame);
					fragment.appendChild(wrap);
				}
				spotFrame.appendChild(el);
			} else {
				fragment.appendChild(el);
			}
		});
		layer.appendChild(fragment);
		layer.dataset.renderedTheme = theme;
	}

	function checkArt(container, theme) {
		// Christmas uses an MP4 as its actual artwork. Do not validate the
		// unrelated JPG poster here: if that optional poster is missing, the
		// old CSS fire digits must NOT be restored over the playing video.
		if (theme === 'christmas') {
			const video = container.querySelector('.christmas-video');
			if (video && !video.dataset.artCheckReady) {
				video.dataset.artCheckReady = '1';
				const markVideoReady = function () {
					artState.christmas = 'ok';
					container.classList.remove('art-failed');
				};
				video.addEventListener('loadeddata', markVideoReady, { once: true });
				video.addEventListener('error', function () {
					// Keep the poster/fallback visible, but never put the legacy
					// animated 3475 fire digits on top of Christmas artwork.
					artState.christmas = 'failed';
					container.classList.remove('art-failed');
				}, { once: true });
				if (video.readyState >= 2) markVideoReady();
			}
			container.classList.remove('art-failed');
			return;
		}

		const file = ART_FILES[theme];
		if (file && !artState[theme]) {
			artState[theme] = 'loading';
			const img = new Image();
			img.onload = function () { artState[theme] = 'ok'; };
			img.onerror = function () {
				artState[theme] = 'failed';
				if (currentContainer && computeActiveTheme() === theme) {
					currentContainer.classList.add('art-failed');
				}
			};
			img.src = file;
		}
		container.classList.toggle('art-failed', artState[theme] === 'failed');
	}

	function applySeasonalTheme(container) {
		const theme = computeActiveTheme();
		container.classList.toggle('halloween-theme', theme === 'halloween');
		container.classList.toggle('christmas-theme', theme === 'christmas');
		container.classList.toggle('valentine-theme', theme === 'valentine');
		container.classList.toggle('cny-theme', theme === 'cny');
		container.classList.toggle('eid-theme', theme === 'eid');
		container.classList.toggle('midautumn-theme', theme === 'midautumn');
		container.classList.toggle('bluefire-theme', theme === 'bluefire');
		container.classList.toggle('thanksgiving-theme', theme === 'thanksgiving');
		container.classList.toggle('newyear-theme', theme === 'newyear');
		// Also flag it on <body> so page-wide elements (buttons, etc.) that
		// aren't inside the banner can react to the same season via CSS,
		// e.g. `body.christmas-theme .btn-apply { ... }`.
		document.body.classList.toggle('halloween-theme', theme === 'halloween');
		document.body.classList.toggle('christmas-theme', theme === 'christmas');
		document.body.classList.toggle('valentine-theme', theme === 'valentine');
		document.body.classList.toggle('cny-theme', theme === 'cny');
		document.body.classList.toggle('eid-theme', theme === 'eid');
		document.body.classList.toggle('midautumn-theme', theme === 'midautumn');
		document.body.classList.toggle('bluefire-theme', theme === 'bluefire');
		document.body.classList.toggle('thanksgiving-theme', theme === 'thanksgiving');
		document.body.classList.toggle('newyear-theme', theme === 'newyear');
		// Seasonal MP4s are deliberately source-less in the initial HTML.
		// Load only the currently active theme, and only after the opening
		// overlay has completed. Inactive themes keep both their poster and
		// video sources unloaded, so neither asset is requested.
		const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		const introComplete = document.body.classList.contains('intro-complete');
		[['bluefire', '.bluefire-video'], ['thanksgiving', '.thanksgiving-video'], ['halloween', '.halloween-video'], ['christmas', '.christmas-video'], ['newyear', '.newyear-video']].forEach(([name, selector]) => {
			const video = container.querySelector(selector);
			if (!video) return;
			video.muted = true;
			video.loop = true;
			video.playsInline = true;
			if (theme === name) {
				// Fetch only the active theme's poster up front so the banner has
				// its visual immediately. The large MP4 itself waits until intro
				// completion; inactive themes request neither poster nor video.
				const posterUrl = video.dataset.poster;
				if (posterUrl && !video.hasAttribute('poster')) video.setAttribute('poster', posterUrl);
				const posterImage = video.parentElement && video.parentElement.querySelector('img[data-src]');
				if (posterImage) {
					posterImage.src = posterImage.dataset.src;
					posterImage.removeAttribute('data-src');
				}
				if (introComplete && !reducedMotion) {
					const source = video.querySelector('source[data-src]');
					if (source) {
						source.src = source.dataset.src;
						source.removeAttribute('data-src');
						video.preload = 'metadata';
						video.load();
					}
					const playPromise = video.play();
					if (playPromise && typeof playPromise.catch === 'function') playPromise.catch(() => {});
				} else {
					video.pause();
				}
			} else {
				video.pause();
			}
		});
		renderSeasonalDecorations(container, theme);
		checkArt(container, theme);
		return theme;
	}

	function initFireBanner() {
		const container = document.getElementById('fire-banner');
		const canvas = document.getElementById('fire-banner-embers');
		if (!container || !canvas) return;
		currentContainer = container;

		// Protect banner artwork from the browser's image/video context menu,
		// drag-to-save and long-press callout on touch devices.
		if (!container.dataset.mediaProtectionReady) {
			container.dataset.mediaProtectionReady = '1';
			['contextmenu', 'dragstart', 'selectstart'].forEach(eventName => {
				container.addEventListener(eventName, event => {
					if (event.cancelable) event.preventDefault();
				}, true);
			});
		}

		// Set class SEBELUM membaca tema, supaya CSS & partikel sinkron.
		let theme = applySeasonalTheme(container);
		// Start the active seasonal MP4 after the opening overlay. The event is
		// the primary signal, but a timeout fallback is required because an event
		// dispatched before this listener is attached would otherwise leave the
		// banner poster-only (or blank) until the user switches themes.
		let introVideoActivationDone = false;
		function activateSeasonalVideo() {
			if (introVideoActivationDone) return;
			introVideoActivationDone = true;
			document.body.classList.add('intro-complete');
			theme = applySeasonalTheme(container);
		}
		document.addEventListener('svs-intro-complete', activateSeasonalVideo, { once: true });
		// Failsafe: the intro lasts 2.5 seconds. Reconcile independently of the
		// custom event so a refresh can never strand the active video in data-src.
		window.setTimeout(activateSeasonalVideo, 3200);
		// BFCache restores may skip normal initialization events; re-check the
		// selected video when the page is restored from the back/forward cache.
		window.addEventListener('pageshow', function (event) {
			if (event.persisted) {
				introVideoActivationDone = false;
				activateSeasonalVideo();
			}
		});

		const ctx = canvas.getContext('2d');
		let particles = [];
		let rafId = null;

		function resize() {
			const rect = container.getBoundingClientRect();
			canvas.width = Math.max(1, Math.round(rect.width));
			canvas.height = Math.max(1, Math.round(rect.height));
		}

		function spawnParticle() {
			const w = canvas.width;
			const h = canvas.height;
			if (theme === 'newyear') {
				particles.push({
					x: w * Math.random(), y: -6, size: 0.7 + Math.random() * 1.3,
					vy: 0.25 + Math.random() * 0.4, vx: (Math.random() - 0.5) * 0.25,
					life: 0, maxLife: 200 + Math.random() * 120,
					colorPick: Math.random(), sway: Math.random() * Math.PI * 2
				});
			} else if (theme === 'halloween') {
				const x = w * (0.05 + Math.random() * 0.9);
				const y = h * (0.7 + Math.random() * 0.28);
				const speed = 0.15 + Math.random() * 0.35;
				const size = 0.6 + Math.random() * 1.6;
				particles.push({
					x, y, size, vy: -speed,
					vx: (Math.random() - 0.5) * 0.15,
					life: 0, maxLife: 90 + Math.random() * 110,
					hueShift: Math.random(), warm: Math.random() > 0.35
				});
			} else if (theme === 'christmas') {
				// Small Christmas baubles, bells and stars drift down gently.
				// Keep the count low so the video and page content stay unobstructed.
				const x = w * (0.04 + Math.random() * 0.92);
				const y = -12;
				const size = 2.2 + Math.random() * 2.2;
				particles.push({
					x, y, size, vy: 0.28 + Math.random() * 0.34,
					vx: (Math.random() - 0.5) * 0.22,
					life: 0, maxLife: 220 + Math.random() * 100,
					colorPick: Math.random(), sway: Math.random() * Math.PI * 2,
					rot: (Math.random() - 0.5) * 0.5,
					ornament: Math.random() < 0.16 ? 'star' : (Math.random() < 0.22 ? 'bell' : 'bauble')
				});
			} else if (theme === 'valentine') {
				// Soft pink / red / gold sparkles and tiny hearts floating gently upward.
				const x = w * (0.04 + Math.random() * 0.92);
				const y = h * (0.75 + Math.random() * 0.3);
				const speed = 0.25 + Math.random() * 0.4;
				const size = 0.8 + Math.random() * 1.9;
				particles.push({
					x, y, size, vy: -speed,
					vx: (Math.random() - 0.5) * 0.2,
					life: 0, maxLife: 150 + Math.random() * 120,
					colorPick: Math.random(), sway: Math.random() * Math.PI * 2,
					heart: Math.random() < 0.4
				});
			} else if (theme === 'cny') {
				// Gold / red firework sparks floating up, plus a few pink blossom
				// petals drifting down over the artwork.
				const petal = Math.random() < 0.25;
				const x = w * (0.04 + Math.random() * 0.92);
				const size = 0.8 + Math.random() * 1.9;
				if (petal) {
					particles.push({
						x, y: -6, size: size * 1.1, vy: 0.2 + Math.random() * 0.25,
						vx: (Math.random() - 0.5) * 0.25,
						life: 0, maxLife: 190 + Math.random() * 140,
						colorPick: 0, sway: Math.random() * Math.PI * 2,
						petal: true, rot: Math.random() * Math.PI
					});
				} else {
					particles.push({
						x, y: h * (0.75 + Math.random() * 0.3), size, vy: -(0.25 + Math.random() * 0.4),
						vx: (Math.random() - 0.5) * 0.2,
						life: 0, maxLife: 150 + Math.random() * 120,
						colorPick: Math.random(), sway: Math.random() * Math.PI * 2
					});
				}
			} else if (theme === 'eid') {
				// Golden lantern-light sparkles (some 4-point stars) with a touch of
				// emerald and pearl white, floating gently upward.
				particles.push({
					x: w * (0.04 + Math.random() * 0.92),
					y: h * (0.75 + Math.random() * 0.3),
					size: 0.8 + Math.random() * 1.9, vy: -(0.22 + Math.random() * 0.35),
					vx: (Math.random() - 0.5) * 0.2,
					life: 0, maxLife: 160 + Math.random() * 130,
					colorPick: Math.random(), sway: Math.random() * Math.PI * 2,
					star: Math.random() < 0.3
				});
			} else if (theme === 'thanksgiving') {
				// Warm amber / pumpkin embers drifting up from the campfire in the
				// Thanksgiving artwork, with a few icy white sparkles for the snow.
				particles.push({
					x: w * (0.08 + Math.random() * 0.84),
					y: h * (0.78 + Math.random() * 0.24),
					size: 0.7 + Math.random() * 1.8, vy: -(0.22 + Math.random() * 0.42),
					vx: (Math.random() - 0.5) * 0.3,
					life: 0, maxLife: 130 + Math.random() * 120,
					colorPick: Math.random(), sway: Math.random() * Math.PI * 2,
					star: Math.random() < 0.2
				});
			} else if (theme === 'bluefire') {
				// Cool cyan/ice sparks rising from the animated Blue Fire artwork.
				particles.push({
					x: w * (0.08 + Math.random() * 0.84),
					y: h * (0.78 + Math.random() * 0.24),
					size: 0.7 + Math.random() * 1.8, vy: -(0.25 + Math.random() * 0.5),
					vx: (Math.random() - 0.5) * 0.28,
					life: 0, maxLife: 120 + Math.random() * 120,
					colorPick: Math.random(), sway: Math.random() * Math.PI * 2,
					star: Math.random() < 0.22
				});
			} else if (theme === 'midautumn') {
				// Warm lantern-light sparkles (gold / orange / lilac / white) rising
				// gently, a few of them 4-point stars, like drifting festival lights.
				particles.push({
					x: w * (0.04 + Math.random() * 0.92),
					y: h * (0.75 + Math.random() * 0.3),
					size: 0.8 + Math.random() * 1.9, vy: -(0.22 + Math.random() * 0.35),
					vx: (Math.random() - 0.5) * 0.2,
					life: 0, maxLife: 160 + Math.random() * 130,
					colorPick: Math.random(), sway: Math.random() * Math.PI * 2,
					star: Math.random() < 0.3
				});
			} else {
				// Default banner: sparks rise from around the flaming shield, which
				// sits in the middle of the picture (not across the whole width).
				const x = w * (0.30 + Math.random() * 0.40);
				const y = h * (0.45 + Math.random() * 0.35);
				const speed = 0.3 + Math.random() * 0.7;
				const size = 0.6 + Math.random() * 1.4;
				particles.push({
					x, y, size, vy: -speed,
					vx: (Math.random() - 0.5) * 0.3,
					life: 0, maxLife: 40 + Math.random() * 50,
					hueShift: Math.random(), warm: Math.random() > 0.35
				});
			}
		}

		function draw() {
			ctx.clearRect(0, 0, canvas.width, canvas.height);

			if (theme === 'newyear') {
				if (Math.random() < 0.18) spawnParticle();
			} else if (theme === 'halloween') {
				if (Math.random() < 0.5) spawnParticle();
			} else if (theme === 'christmas') {
				if (Math.random() < 0.045) spawnParticle();
			} else if (theme === 'valentine') {
				if (Math.random() < 0.5) spawnParticle();
			} else if (theme === 'cny') {
				if (Math.random() < 0.55) spawnParticle();
			} else if (theme === 'eid') {
				if (Math.random() < 0.5) spawnParticle();
			} else if (theme === 'thanksgiving') {
				if (Math.random() < 0.6) spawnParticle();
			} else if (theme === 'bluefire') {
				if (Math.random() < 0.65) spawnParticle();
			} else if (theme === 'midautumn') {
				if (Math.random() < 0.5) spawnParticle();
			} else {
				if (Math.random() < 0.85) spawnParticle();
				if (Math.random() < 0.35) spawnParticle();
			}

			for (let i = particles.length - 1; i >= 0; i--) {
				const p = particles[i];
				if (theme === 'newyear' || theme === 'christmas' || theme === 'valentine' || theme === 'cny' || theme === 'eid' || theme === 'midautumn' || theme === 'bluefire' || theme === 'thanksgiving') {
					p.x += p.vx + Math.sin((p.life + p.sway * 20) * 0.04) * (theme === 'christmas' ? 0.48 : 0.3);
					p.y += p.vy;
					if (theme === 'christmas') p.rot += p.ornament === 'star' ? 0.012 : 0.006;
				} else {
					p.x += p.vx + (theme === 'halloween' ? Math.sin(p.life * 0.05) * 0.15 : 0);
					p.y += p.vy;
					p.vy -= 0.002;
				}
				p.life++;
				const t = p.life / p.maxLife;
				if (t >= 1 || p.y > canvas.height + 10 || ((theme === 'valentine' || theme === 'cny' || theme === 'eid' || theme === 'midautumn' || theme === 'bluefire' || theme === 'thanksgiving') && p.y < -10)) { particles.splice(i, 1); continue; }
				const alpha = Math.sin(Math.PI * t) * 0.9;
				let r, g, b;
				if (theme === 'newyear') {
					if (p.colorPick < 0.45) { r = 255; g = 211; b = 106; }      // gold
					else if (p.colorPick < 0.75) { r = 143; g = 227; b = 255; } // ice
					else { r = 255; g = 255; b = 255; }                         // snow
				} else if (theme === 'halloween') {
					if (p.warm) { r = 255; g = 170; b = 60; }
					else { r = 200; g = 225; b = 255; }
				} else if (theme === 'christmas') {
					if (p.colorPick < 0.38) { r = 220; g = 45; b = 58; }       // ruby red
					else if (p.colorPick < 0.70) { r = 235; g = 190; b = 82; }  // warm gold
					else if (p.colorPick < 0.90) { r = 42; g = 155; b = 94; }   // evergreen
					else { r = 245; g = 242; b = 225; }                        // pearl
				} else if (theme === 'valentine') {
					if (p.colorPick < 0.4) { r = 255; g = 105; b = 160; }       // rose pink
					else if (p.colorPick < 0.65) { r = 235; g = 45; b = 85; }   // crimson
					else if (p.colorPick < 0.85) { r = 255; g = 215; b = 110; } // gold
					else { r = 255; g = 235; b = 245; }                         // pearl white
				} else if (theme === 'cny') {
					if (p.petal) { r = 255; g = 182; b = 203; }                 // blossom pink
					else if (p.colorPick < 0.4) { r = 255; g = 205; b = 90; }   // gold
					else if (p.colorPick < 0.7) { r = 240; g = 50; b = 40; }    // lucky red
					else if (p.colorPick < 0.88) { r = 255; g = 140; b = 40; }  // orange
					else { r = 255; g = 240; b = 200; }                         // warm white
				} else if (theme === 'eid') {
					if (p.colorPick < 0.5) { r = 255; g = 214; b = 110; }        // gold
					else if (p.colorPick < 0.72) { r = 255; g = 240; b = 205; }  // warm pearl
					else if (p.colorPick < 0.88) { r = 80; g = 220; b = 150; }   // emerald
					else { r = 255; g = 255; b = 255; }                          // white sparkle
				} else if (theme === 'thanksgiving') {
					if (p.colorPick < 0.40) { r = 255; g = 168; b = 50; }        // amber ember
					else if (p.colorPick < 0.68) { r = 255; g = 118; b = 28; }  // pumpkin orange
					else if (p.colorPick < 0.86) { r = 255; g = 214; b = 110; } // harvest gold
					else { r = 235; g = 246; b = 255; }                         // icy white
				} else if (theme === 'bluefire') {
					if (p.colorPick < 0.38) { r = 45; g = 220; b = 255; }        // cyan
					else if (p.colorPick < 0.68) { r = 30; g = 140; b = 255; }   // electric blue
					else if (p.colorPick < 0.88) { r = 125; g = 235; b = 255; }  // ice
					else { r = 235; g = 250; b = 255; }                         // white
				} else if (theme === 'midautumn') {
					if (p.colorPick < 0.4) { r = 255; g = 214; b = 110; }        // gold
					else if (p.colorPick < 0.65) { r = 255; g = 150; b = 60; }   // lantern orange
					else if (p.colorPick < 0.85) { r = 205; g = 170; b = 255; }  // lilac
					else { r = 255; g = 250; b = 235; }                          // moon white
				} else {
					r = 255;
					g = 120 + p.hueShift * 100;
					b = 20 + p.hueShift * 60;
				}
				ctx.beginPath();
				ctx.fillStyle = `rgba(${r | 0},${g | 0},${b | 0},${alpha})`;
				ctx.shadowColor = (theme === 'newyear' || theme === 'halloween' || theme === 'christmas' || theme === 'valentine' || theme === 'cny' || theme === 'eid' || theme === 'midautumn' || theme === 'bluefire' || theme === 'thanksgiving') ? `rgba(${r | 0},${g | 0},${b | 0},${alpha})` : `rgba(255,140,0,${alpha})`;
				ctx.shadowBlur = (theme === 'bluefire' || theme === 'thanksgiving') ? 7 : (theme === 'halloween' ? 4 : 5);
				const radius = p.size * (1 - t * 0.4);
				if (theme === 'christmas' && p.ornament) {
					// Rotate each ornament slightly as it falls.
					ctx.save();
					ctx.translate(p.x, p.y);
					ctx.rotate(p.rot);
					ctx.fillStyle = `rgba(${r | 0},${g | 0},${b | 0},${alpha})`;
					ctx.strokeStyle = `rgba(255,245,220,${alpha * 0.9})`;
					ctx.lineWidth = 0.8;
					if (p.ornament === 'star') {
						const outer = radius * 2.25, inner = outer * 0.46;
						ctx.beginPath();
						for (let point = 0; point < 10; point++) {
							const angle = -Math.PI / 2 + point * Math.PI / 5;
							const rr = point % 2 === 0 ? outer : inner;
							const px = Math.cos(angle) * rr, py = Math.sin(angle) * rr;
							if (point === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
						}
						ctx.closePath(); ctx.fill(); ctx.stroke();
					} else if (p.ornament === 'bell') {
						ctx.beginPath();
						ctx.moveTo(-radius * 0.75, -radius * 0.1);
						ctx.quadraticCurveTo(-radius * 0.7, -radius * 1.35, 0, -radius * 1.35);
						ctx.quadraticCurveTo(radius * 0.7, -radius * 1.35, radius * 0.75, -radius * 0.1);
						ctx.lineTo(radius, radius * 0.65);
						ctx.lineTo(-radius, radius * 0.65);
						ctx.closePath(); ctx.fill(); ctx.stroke();
						ctx.beginPath(); ctx.arc(0, radius * 0.72, radius * 0.18, 0, Math.PI * 2); ctx.fill();
					} else {
						ctx.beginPath(); ctx.arc(0, 0, radius, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
						ctx.fillStyle = `rgba(255,255,255,${alpha * 0.42})`;
						ctx.beginPath(); ctx.ellipse(-radius * 0.32, -radius * 0.32, radius * 0.25, radius * 0.42, -0.55, 0, Math.PI * 2); ctx.fill();
					}
					// Tiny metallic cap and hanging loop.
					ctx.fillStyle = `rgba(232,205,135,${alpha})`;
					ctx.fillRect(-radius * 0.28, -radius * 1.12, radius * 0.56, radius * 0.3);
					ctx.strokeStyle = `rgba(232,205,135,${alpha})`;
					ctx.beginPath(); ctx.arc(0, -radius * 1.25, radius * 0.22, Math.PI, 0); ctx.stroke();
					ctx.restore();
				} else if ((theme === 'eid' || theme === 'midautumn' || theme === 'bluefire' || theme === 'thanksgiving') && p.star) {
					// Tiny 4-point sparkle star.
					const k = radius * 2.2;
					ctx.moveTo(p.x, p.y - k);
					ctx.quadraticCurveTo(p.x, p.y, p.x + k, p.y);
					ctx.quadraticCurveTo(p.x, p.y, p.x, p.y + k);
					ctx.quadraticCurveTo(p.x, p.y, p.x - k, p.y);
					ctx.quadraticCurveTo(p.x, p.y, p.x, p.y - k);
				} else if (theme === 'cny' && p.petal) {
					// Blossom petal: a small tilted ellipse that slowly turns as it falls.
					ctx.ellipse(p.x, p.y, radius * 1.7, radius * 0.95, p.rot + p.life * 0.03, 0, Math.PI * 2);
				} else if (theme === 'valentine' && p.heart) {
					// Tiny heart (two lobes + point), scaled from the particle size.
					const k = radius * 1.6;
					ctx.moveTo(p.x, p.y + k * 0.9);
					ctx.bezierCurveTo(p.x - k * 1.6, p.y - k * 0.2, p.x - k * 0.8, p.y - k * 1.4, p.x, p.y - k * 0.5);
					ctx.bezierCurveTo(p.x + k * 0.8, p.y - k * 1.4, p.x + k * 1.6, p.y - k * 0.2, p.x, p.y + k * 0.9);
				} else {
					ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
				}
				ctx.fill();
			}

			rafId = requestAnimationFrame(draw);
		}

		resize();
		window.addEventListener('resize', resize);
		// Also follow any change of the banner's own size (theme switch, images or
		// fonts finishing loading), not just window resizes.
		if (window.ResizeObserver) new ResizeObserver(resize).observe(container);

		// Hormati preferensi reduced motion pengguna.
		const prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		if (!prefersReducedMotion) {
			draw();
		}

		// Hentikan animasi saat tab tidak aktif untuk hemat resource.
		document.addEventListener('visibilitychange', function () {
			if (document.hidden) {
				if (rafId) cancelAnimationFrame(rafId);
				rafId = null;
			} else if (!rafId && !prefersReducedMotion && !document.body.classList.contains('svs-apply-modal-open')) {
				draw();
			}
		});

		// Hentikan juga partikel canvas ini saat modal "Apply for Time Slot"
		// sedang terbuka, lalu lanjutkan lagi begitu modal ditutup (bekerja
		// berdampingan dengan aturan CSS animation-play-state di style.css,
		// yang menghentikan semua animasi berbasis @keyframes).
		const applyModalObserver = new MutationObserver(function () {
			const paused = document.body.classList.contains('svs-apply-modal-open');
			if (paused) {
				if (rafId) cancelAnimationFrame(rafId);
				rafId = null;
			} else if (!rafId && !prefersReducedMotion && !document.hidden) {
				draw();
			}
		});
		applyModalObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });

		// Dipanggil setiap kali tema berubah (President mengganti lewat Theme
		// Switcher, atau perubahan dari server diterima lewat realtime/polling),
		// supaya banner berubah langsung tanpa reload halaman.
		window.__svsReapplyBannerTheme = function () {
			theme = applySeasonalTheme(container);
			particles = [];
			resize(); // the banner height differs per theme on desktop
			notifyThemeChanged(theme);
		};
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', initFireBanner);
	} else {
		initFireBanner();
	}

	// ============ SINKRONISASI TEMA DENGAN DATABASE ============
	// Sumber kebenaran tema manual = tabel `theme_settings` (baris 'main').
	// Semua pengunjung membaca nilainya saat halaman dibuka, lalu menerima
	// perubahan lewat Supabase Realtime (plus polling/visibility sebagai
	// cadangan kalau koneksi realtime terputus, mis. PWA di background).
	const THEME_TABLE = 'theme_settings';
	const THEME_ROW_ID = 'main';
	const THEME_POLL_MS = 60000;

	function getClient() {
		try { return (typeof getSupabase === 'function') ? getSupabase() : null; }
		catch (e) { return null; }
	}

	function notifyThemeChanged(theme) {
		if (onThemeChangeCb) onThemeChangeCb(theme);
		try {
			document.dispatchEvent(new CustomEvent('svs-theme-changed', { detail: { theme: theme } }));
		} catch (e) { /* ignore */ }
	}

	function reapplyTheme() {
		if (window.__svsReapplyBannerTheme) window.__svsReapplyBannerTheme();
		else if (currentContainer) notifyThemeChanged(applySeasonalTheme(currentContainer));
	}

	// Terapkan nilai dari server: simpan ke cache lokal, dan hanya render ulang
	// banner kalau override-nya memang berubah (hindari reset animasi tiap polling).
	function applyRemoteValue(value) {
		const before = getOverride();
		setOverride(VALID_THEMES.includes(value) ? value : 'auto');
		if (getOverride() !== before) reapplyTheme();
	}

	async function fetchRemoteTheme() {
		const client = getClient();
		if (!client) return;
		try {
			const { data, error } = await client
				.from(THEME_TABLE)
				.select('theme_override')
				.eq('id', THEME_ROW_ID)
				.maybeSingle();
			if (error) throw error;
			applyRemoteValue(data ? data.theme_override : 'auto');
		} catch (err) {
			// Offline / tabel belum dibuat: tetap pakai cache terakhir.
			console.warn('Could not load seasonal theme from database:', err);
		}
	}

	function subscribeRemoteTheme() {
		const client = getClient();
		if (!client) return;
		try {
			client
				.channel('theme_settings_changes')
				.on('postgres_changes', { event: '*', schema: 'public', table: THEME_TABLE }, (payload) => {
					if (payload.eventType === 'DELETE') applyRemoteValue('auto');
					else applyRemoteValue(payload.new && payload.new.theme_override);
				})
				.subscribe();
		} catch (err) {
			console.warn('Theme realtime subscription failed, relying on polling:', err);
		}
	}

	function startRemoteThemeSync() {
		fetchRemoteTheme();
		subscribeRemoteTheme();
		setInterval(fetchRemoteTheme, THEME_POLL_MS);
		document.addEventListener('visibilitychange', function () {
			if (document.visibilityState === 'visible') fetchRemoteTheme();
		});
	}

	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', startRemoteThemeSync);
	} else {
		startRemoteThemeSync();
	}

	// ============ PUBLIC API (dipakai oleh menu Theme Switcher President) ============
	window.SVSSeasonalTheme = {
		// 'halloween' | 'christmas' | 'valentine' | 'cny' | 'eid' | 'midautumn' | 'bluefire' | 'thanksgiving' | 'none' | 'auto'
		// Menyimpan ke database supaya berlaku untuk semua pengguna. Mengembalikan
		// Promise<boolean>: true kalau berhasil disimpan, false kalau gagal
		// (mis. bukan staff yang login, atau migrasi SQL belum dijalankan).
		setTheme: async function (value) {
			const v = (!value || value === 'auto') ? 'auto' : value;
			if (v !== 'auto' && !VALID_THEMES.includes(v)) return false;
			const client = getClient();
			if (!client) return false;
			try {
				const { error } = await client
					.from(THEME_TABLE)
					.upsert({ id: THEME_ROW_ID, theme_override: v, updated_at: new Date().toISOString() }, { onConflict: 'id' });
				if (error) throw error;
			} catch (err) {
				console.error('Failed to save seasonal theme:', err);
				return false;
			}
			applyRemoteValue(v);
			return true;
		},
		// Ambil ulang nilai terbaru dari server (dipakai saat modal dibuka).
		refresh: fetchRemoteTheme,
		// Tema yang benar-benar tampil sekarang (setelah override/tanggal dihitung).
		getActiveTheme: function () {
			return computeActiveTheme();
		},
		// 'halloween' | 'christmas' | 'valentine' | 'cny' | 'eid' | 'midautumn' | 'bluefire' | 'thanksgiving' | 'none' jika dipaksa manual, atau null jika Auto.
		getOverride: getOverride,
		onChange: function (cb) { onThemeChangeCb = cb; }
	};

	// ============ COUNTDOWN TAHUN BARU 2027 ============
	// Tampil 30 Des 2026 - 1 Jan 2027, mengikuti jam perangkat pengunjung.
	// Sekalian mengganti tema tepat saat tanggal berubah, tanpa perlu refresh.
	let lastAutoTheme = computeActiveTheme();
	// MODE TES (hanya di browser yang membuka URL-nya):
	//   ?nytest=10                -> mulai 10 detik sebelum 1 Jan 2027
	//   ?nytest=2026-12-30T12:00  -> pura-pura sekarang tanggal tersebut
	const testValue = new URLSearchParams(location.search).get('nytest');
	let timeOffset = 0;
	if (testValue) {
		const start = /^\d+$/.test(testValue)
			? new Date(2027, 0, 1).getTime() - Number(testValue) * 1000
			: new Date(testValue).getTime();
		if (!isNaN(start)) timeOffset = start - Date.now();
	}
	function tickNewYear() {
		const now = new Date(Date.now() + timeOffset);
		const theme = computeActiveTheme(); // tema tetap ikut jam asli
		if (theme !== lastAutoTheme) { lastAutoTheme = theme; reapplyTheme(); }

		const box = document.getElementById('ny-countdown');
		if (!box) return;
		const show = now >= new Date(2026, 11, 30) && now < new Date(2027, 0, 2);
		box.classList.toggle('hidden', !show);
		if (!show) return;
		const left = Math.max(0, Math.ceil((new Date(2027, 0, 1) - now) / 1000));
		box.classList.toggle('is-done', left === 0);
		const parts = {
			days: Math.floor(left / 86400), hours: Math.floor(left / 3600) % 24,
			minutes: Math.floor(left / 60) % 60, seconds: left % 60
		};
		Object.keys(parts).forEach(function (key) {
			box.querySelector('[data-ny="' + key + '"]').textContent = String(parts[key]).padStart(2, '0');
		});
	}
	tickNewYear();
	setInterval(tickNewYear, 1000);
})();
