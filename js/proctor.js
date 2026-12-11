/**
 * PROCTORING ENGINE - Sistem Proteksi & Keamanan Ujian CBT (Enhanced)
 */
const Proctor = {
    tabSwitchCount: 0,
    lastViolationTime: 0,
    lastViolationPrevCount: 0,
    wasBlockedBeforeLastViolation: false,
    isBlocked: false,
    pressTimer: null,
    baseWidth: window.innerWidth,
    baseHeight: window.innerHeight,
    initialized: false,
    isPromptOpen: false,
    isRedirecting: false,
    isUnloading: false,

    // Konfigurasi Default (Bisa ditimpa oleh objek CONFIG global jika ada)
    getConfig() {
        return {
            maxViolations: (typeof CONFIG !== 'undefined' && CONFIG.PROCTOR?.MAX_TAB_SWITCH_WARNINGS) || 3,
            passwordReset: (typeof CONFIG !== 'undefined' && CONFIG.PROCTOR?.PASSWORD_RESET) || "12345",
            bypassPassword: (typeof CONFIG !== 'undefined' && CONFIG.PROCTOR?.BYPASS_PASSWORD) || "GURU123",
            autoSubmit: (typeof CONFIG !== 'undefined' && CONFIG.PROCTOR?.AUTO_SUBMIT_ON_MAX_VIOLATION) ?? true,
            enableRightClick: (typeof CONFIG !== 'undefined' && CONFIG.PROCTOR?.ENABLE_DISABLE_RIGHT_CLICK) ?? true,
            enableDevTools: (typeof CONFIG !== 'undefined' && CONFIG.PROCTOR?.ENABLE_DISABLE_DEVTOOLS_KEYS) ?? true,
            enableAntiTab: (typeof CONFIG !== 'undefined' && CONFIG.PROCTOR?.ENABLE_ANTI_TAB_SWITCH) ?? true,
            enableCopyPaste: (typeof CONFIG !== 'undefined' && CONFIG.PROCTOR?.ENABLE_DISABLE_COPY_PASTE) ?? true,
            enableSplitScreenCheck: (typeof CONFIG !== 'undefined' && CONFIG.PROCTOR?.ENABLE_SPLIT_SCREEN_CHECK) ?? true,
            requireExambro: (typeof CONFIG !== 'undefined' && CONFIG.PROCTOR?.REQUIRE_EXAMBRO) ?? true,
            allowedUserAgents: (typeof CONFIG !== 'undefined' && CONFIG.PROCTOR?.ALLOWED_USER_AGENTS) || ["Exambro", "ExamBrowser"],
            loginUrl: (typeof CONFIG !== 'undefined' && CONFIG.PROCTOR?.LOGIN_URL) || "index.html"
        };
    },

    init() {
        if (this.initialized) return;
        this.initialized = true;
        this.isUnloading = false;

        // 0. Tangkap event refresh / tutup halaman agar tidak dianggap pelanggaran pindah tab
        this.initPageUnloadGuard();

        // 1. Daftarkan shortcut reset admin PALING AWAL agar tetap aktif meski terblokir
        this.initAdminReset();

        const config = this.getConfig();

        // 2. Validasi Wajib Exambro (Tolak jika dibuka lewat browser biasa, kecuali sudah diizinkan pengawas)
        if (config.requireExambro && !this.cekWajibExambro(config.allowedUserAgents)) {
            return;
        }

        // 3. Load status terblokir & hitungan lama dari sessionStorage
        this.isBlocked = sessionStorage.getItem('cbt_is_blocked') === 'true';
        this.tabSwitchCount = parseInt(sessionStorage.getItem('cbt_tab_switches'), 10) || 0;

        this.updateDisplay();
        this.tampilkanBadgeExambro();

        if (this.isBlocked) {
            this.blockExam();
            return;
        }

        if (config.enableRightClick) this.disableRightClick();
        if (config.enableDevTools) this.disableDevToolsKeys();
        if (config.enableCopyPaste) this.disableCopyPaste();
        if (config.enableAntiTab) this.initTabSwitchMonitoring();
        if (config.enableSplitScreenCheck) this.initSplitScreenMonitoring();
    },

    // Mencegah aksi refresh/reload halaman dihitung sebagai pelanggaran
    initPageUnloadGuard() {
        const handleUnload = () => {
            this.isUnloading = true;

            // Rollback otomatis jika browser sempat memicu visibilitychange sesaat sebelum beforeunload
            if (this.lastViolationTime && (Date.now() - this.lastViolationTime < 1500)) {
                sessionStorage.setItem('cbt_tab_switches', this.lastViolationPrevCount);
                if (!this.wasBlockedBeforeLastViolation) {
                    sessionStorage.removeItem('cbt_is_blocked');
                }
            }
        };

        window.addEventListener('beforeunload', handleUnload, true);
        window.addEventListener('pagehide', handleUnload, true);
    },

    // Validasi apakah halaman dibuka dari WebView Exambro atau sudah mendapat izin khusus pengawas
    cekWajibExambro(customKeywords = []) {
        if (sessionStorage.getItem('cbt_exambro_bypass') === 'true') {
            return true;
        }

        const ua = navigator.userAgent || "";
        const isAndroidWebView = /; wv\)/i.test(ua) || (/Android/i.test(ua) && /Version\/\d+\.\d+/i.test(ua));
        const isIOSWebView = /(iPhone|iPod|iPad).*AppleWebKit(?!.*Safari)/i.test(ua);
        const isCustomExambro = customKeywords.some(kw => ua.toLowerCase().includes(kw.toLowerCase()));

        if (!isAndroidWebView && !isIOSWebView && !isCustomExambro) {
            const blockScreen = document.getElementById('blockScreen');
            const pesanBlokir = `
                <div style="text-align:center; padding:28px; max-width:440px; margin:auto; font-family:sans-serif; color:#ffffff;">
                    <div style="display:inline-block; background:rgba(0,0,0,0.25); border:1px solid rgba(255,255,255,0.4); padding:6px 14px; border-radius:999px; font-size:12px; font-weight:700; letter-spacing:1px; margin-bottom:14px;">
                        PERINGATAN KEAMANAN
                    </div>
                    <h2 style="color:#ffffff; font-size:26px; font-weight:800; margin:0 0 12px 0; text-shadow:0 2px 4px rgba(0,0,0,0.25);">
                        AKSES DITOLAK
                    </h2>
                    <p style="color:#ffffff; font-size:16px; line-height:1.65; margin:0 0 24px 0;">
                        Ujian ini wajib dibuka menggunakan aplikasi 
                        <span style="background:#fef08a; color:#7f1d1d; padding:2px 8px; border-radius:4px; font-weight:800;">Exambro</span>.<br>
                        Dilarang membuka tautan ujian melalui browser biasa (Chrome / Safari).
                    </p>
                    <button id="btnBypassExambro" type="button" style="background:#ffffff; color:#991b1b; border:none; padding:12px 20px; border-radius:8px; font-size:14px; font-weight:700; cursor:pointer; box-shadow:0 4px 10px rgba(0,0,0,0.2);">
                        🔑 Izin Akses Khusus (Pengawas)
                    </button>
                </div>
            `;

            if (blockScreen) {
                blockScreen.innerHTML = pesanBlokir;
                blockScreen.style.display = 'flex';
            } else {
                document.body.innerHTML = `<div style="display:flex; align-items:center; justify-content:center; height:100vh; background:#b91c1c;">${pesanBlokir}</div>`;
            }
            document.body.style.overflow = "hidden";

            const btnBypass = document.getElementById('btnBypassExambro');
            if (btnBypass) {
                btnBypass.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    this.verifikasiBypass();
                });
            }

            return false;
        }

        return true;
    },

    // Verifikasi kode izin khusus untuk masuk lewat browser biasa
    verifikasiBypass() {
        if (this.isPromptOpen || this.isRedirecting) return;
        this.isPromptOpen = true;

        try {
            const kode = prompt("MASUKKAN KODE IZIN KHUSUS PENGAWAS:");
            if (!kode) return;

            const config = this.getConfig();
            if (kode.trim() === config.bypassPassword) {
                this.isRedirecting = true;
                this.isUnloading = true;
                sessionStorage.setItem('cbt_exambro_bypass', 'true');
                window.location.reload();
            } else {
                alert("Kode Izin Khusus Salah! Hubungi pengawas ujian.");
            }
        } finally {
            this.isPromptOpen = false;
        }
    },

    // Verifikasi kode pengawas untuk membuka blokir pelanggaran tanpa menghapus jawaban
    bukaBlokirPengawas() {
        if (this.isPromptOpen || this.isRedirecting) return;
        this.isPromptOpen = true;

        try {
            const kode = prompt("MASUKKAN KODE PENGAWAS (BYPASS):");
            if (!kode) return;

            const config = this.getConfig();
            if (kode.trim() === config.bypassPassword) {
                this.isRedirecting = true;
                this.isUnloading = true;
                sessionStorage.removeItem('cbt_is_blocked');
                sessionStorage.setItem('cbt_tab_switches', '0');
                window.location.reload();
            } else {
                alert("Kode Pengawas Salah!");
            }
        } finally {
            this.isPromptOpen = false;
        }
    },

    // Menampilkan lencana status Exambro atau Akses Khusus bagi guru pengawas
    tampilkanBadgeExambro() {
        const elemInfo = document.getElementById('infoPelanggaran');
        if (elemInfo && !document.getElementById('badgeExambro')) {
            const isBypass = sessionStorage.getItem('cbt_exambro_bypass') === 'true';
            const badge = document.createElement('span');
            badge.id = 'badgeExambro';

            if (isBypass) {
                badge.innerText = ' • Akses Khusus (Browser)';
                badge.style.color = '#d97706';
            } else {
                badge.innerText = ' • Exambro Aktif';
                badge.style.color = '#16a34a';
            }

            badge.style.fontSize = '0.85em';
            badge.style.fontWeight = 'bold';
            elemInfo.insertAdjacentElement('afterend', badge);
        }
    },

    updateDisplay() {
        const elemCount = document.getElementById('violationCount');
        if (elemCount) {
            elemCount.textContent = this.tabSwitchCount;
        }

        const elemInfo = document.getElementById('infoPelanggaran');
        if (elemInfo) {
            if (!elemCount) {
                elemInfo.innerText = `Pelanggaran: ${this.tabSwitchCount} kali`;
            }
            elemInfo.style.color = this.tabSwitchCount > 0 ? '#dc2626' : '#475569';
            elemInfo.style.fontWeight = 'bold';
        }
    },

    catatPelanggaran() {
        // Jangan catat jika halaman sedang di-refresh / ditutup
        if (this.isUnloading || this.isRedirecting) return;

        const modalPeringatan = document.getElementById('customPeringatan');
        const isModalOpen = modalPeringatan && modalPeringatan.style.display === 'flex';
        const isQuizActive = document.getElementById('quizArea')?.style.display !== 'none';

        if (sessionStorage.getItem('ujianSelesai') === 'true' || window.isConfirming || this.isBlocked || isModalOpen || !isQuizActive) {
            return;
        }

        const now = Date.now();
        if (now - this.lastViolationTime < 2000) return;

        // Simpan kondisi sebelum ditambah (untuk rollback jika ternyata ini event refresh)
        this.lastViolationPrevCount = this.tabSwitchCount;
        this.wasBlockedBeforeLastViolation = this.isBlocked;
        this.lastViolationTime = now;

        this.tabSwitchCount++;
        sessionStorage.setItem('cbt_tab_switches', this.tabSwitchCount);
        this.updateDisplay();

        if (typeof simpanDataKeStorage === 'function') {
            simpanDataKeStorage();
        }

        const config = this.getConfig();
        if (this.tabSwitchCount >= config.maxViolations) {
            if (config.autoSubmit && typeof selesaiUjian === 'function') {
                selesaiUjian();
            }
            this.blockExam();
        } else {
            const sisa = config.maxViolations - this.tabSwitchCount;
            this.tampilkanAlert(`Kamu terdeteksi meninggalkan layar ujian sebanyak <span class="peringatan-angka">${this.tabSwitchCount} KALI</span>.<br>Sisa kesempatan: <b>${sisa} kali</b>.<br><br>Aktivitas ini dicatat oleh sistem. Harap tetap fokus!`);
        }
    },

    initTabSwitchMonitoring() {
        document.addEventListener('visibilitychange', () => {
            if (this.isUnloading) return;
            if (document.hidden || document.visibilityState === 'hidden') {
                this.catatPelanggaran();
            }
        });

        window.addEventListener('blur', () => {
            if (this.isUnloading) return;
            setTimeout(() => {
                if (!this.isUnloading && !document.hasFocus()) {
                    this.catatPelanggaran();
                }
            }, 150);
        });
    },

    initSplitScreenMonitoring() {
        window.addEventListener('resize', () => {
            if (this.isUnloading) return;
            const activeTag = document.activeElement?.tagName;
            if (activeTag === 'INPUT' || activeTag === 'TEXTAREA') return;

            const currentW = window.innerWidth;
            const currentH = window.innerHeight;

            const wasLandscape = this.baseWidth > this.baseHeight;
            const isLandscape = currentW > currentH;
            if (wasLandscape !== isLandscape) {
                this.baseWidth = currentW;
                this.baseHeight = currentH;
                return;
            }

            if (currentH < this.baseHeight * 0.72 || currentW < this.baseWidth * 0.72) {
                this.catatPelanggaran();
            }
        });
    },

    disableRightClick() {
        document.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            this.tampilkanAlert("<b>Peringatan Proctor:</b><br>Klik kanan dilarang selama berada di sistem ujian!");
        });
    },

    disableDevToolsKeys() {
        document.addEventListener('keydown', (e) => {
            const isF12 = e.keyCode === 123 || e.key === 'F12';
            const isInspectShortcut = e.ctrlKey && e.shiftKey && [73, 74, 67, 85].includes(e.keyCode);
            const isViewSource = e.ctrlKey && (e.keyCode === 85 || e.key.toUpperCase() === 'U');

            if (isF12 || isInspectShortcut || isViewSource) {
                e.preventDefault();
                this.tampilkanAlert("<b>Peringatan Proctor:</b><br>Akses Developer Tools / Inspeksi Elemen dilarang!");
                return false;
            }
        });
    },

    disableCopyPaste() {
        ['copy', 'cut', 'paste', 'selectstart'].forEach(eventType => {
            document.addEventListener(eventType, (e) => {
                const tag = e.target.tagName;
                if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
                    e.preventDefault();
                }
            });
        });
    },

    blockExam() {
        this.isBlocked = true;
        sessionStorage.setItem('cbt_is_blocked', 'true');

        this.tutupPeringatan();

        const blockScreen = document.getElementById('blockScreen');
        const tombolAksiBlokir = `
            <div id="wrapUnlockPengawas" style="margin-top:22px; display:flex; flex-wrap:wrap; gap:12px; justify-content:center; align-items:center;">
                <button id="btnUnlockPengawas" type="button" style="background:#ffffff; color:#991b1b; border:none; padding:12px 20px; border-radius:8px; font-size:14px; font-weight:700; cursor:pointer; box-shadow:0 4px 10px rgba(0,0,0,0.25);">
                    🔑 Buka Blokir (Kode Pengawas)
                </button>
                <button id="btnResetAdminBlock" type="button" style="background:rgba(0,0,0,0.35); color:#ffffff; border:1.5px solid rgba(255,255,255,0.75); padding:11px 20px; border-radius:8px; font-size:14px; font-weight:700; cursor:pointer;">
                    🔄 Reset Admin
                </button>
            </div>
        `;

        if (blockScreen) {
            blockScreen.style.display = 'flex';
            blockScreen.style.flexDirection = 'column';
            blockScreen.style.alignItems = 'center';
            blockScreen.style.justifyContent = 'center';

            if (!document.getElementById('wrapUnlockPengawas')) {
                blockScreen.insertAdjacentHTML('beforeend', tombolAksiBlokir);
            }
        } else {
            document.body.innerHTML = `
                <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; height:100vh; background:#b91c1c; color:#ffffff; font-family:sans-serif; padding:24px; text-align:center;">
                    <h1 style="margin:0 0 12px 0;">AKSES UJIAN DIBLOKIR</h1>
                    <p style="margin:0 0 16px 0;">Batas pelanggaran telah terlampaui.</p>
                    ${tombolAksiBlokir}
                </div>
            `;
        }

        const btnUnlock = document.getElementById('btnUnlockPengawas');
        if (btnUnlock) {
            btnUnlock.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.bukaBlokirPengawas();
            };
        }

        const btnReset = document.getElementById('btnResetAdminBlock');
        if (btnReset) {
            btnReset.onclick = (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.verifikasiReset();
            };
        }

        document.body.style.overflow = "hidden";

        if (window.timerInterval) clearInterval(window.timerInterval);
    },

    tampilkanAlert(pesan) {
        const modalPeringatan = document.getElementById('customPeringatan');
        const textEl = document.getElementById('peringatanText');

        if (modalPeringatan && textEl) {
            textEl.innerHTML = pesan;
            modalPeringatan.style.display = 'flex';

            const box = modalPeringatan.querySelector('.peringatan-box');
            if (box) {
                box.style.animation = 'none';
                void box.offsetWidth;
                box.style.animation = '';
            }
        } else {
            console.warn("Peringatan Proctor:", pesan);
        }
    },

    tutupPeringatan() {
        const modalPeringatan = document.getElementById('customPeringatan');
        if (modalPeringatan) {
            modalPeringatan.style.display = 'none';
        }
        this.lastViolationTime = Date.now();
    },

    // Reset Ujian Rahasia (Desktop & Mobile) - Menghapus semua data & kembali ke Login
    initAdminReset() {
        document.addEventListener('keydown', (e) => {
            if (e.repeat) return;
            const isNine = e.code === 'Digit9' || e.code === 'Numpad9' || e.keyCode === 57 || e.key === '(';

            if (e.ctrlKey && e.shiftKey && isNine) {
                e.preventDefault();
                e.stopPropagation();
                this.verifikasiReset();
            }
        }, true);

        const blockScreen = document.getElementById('blockScreen');
        const setupLongPress = (elem) => {
            if (!elem) return;
            elem.addEventListener('touchstart', (e) => {
                if (e.target.closest('button')) return;

                if (this.pressTimer) clearTimeout(this.pressTimer);
                this.pressTimer = setTimeout(() => {
                    this.pressTimer = null;
                    this.verifikasiReset();
                }, 5000);
            }, { passive: true });

            const cancel = () => {
                if (this.pressTimer) {
                    clearTimeout(this.pressTimer);
                    this.pressTimer = null;
                }
            };
            elem.addEventListener('touchend', cancel);
            elem.addEventListener('touchmove', cancel);
        };

        setupLongPress(blockScreen);
        document.querySelectorAll('img').forEach((img) => {
            if (!blockScreen || !blockScreen.contains(img)) {
                setupLongPress(img);
            }
        });
    },

    verifikasiReset() {
        if (this.isPromptOpen || this.isRedirecting) return;
        this.isPromptOpen = true;

        try {
            const pass = prompt("PASSWORD RESET ADMIN:");
            if (!pass) return;

            const config = this.getConfig();
            if (pass.trim() === config.passwordReset) {
                this.isRedirecting = true;
                this.isUnloading = true;
                sessionStorage.clear();
                localStorage.clear();
                alert("Sistem berhasil di-reset! Mengalihkan ke halaman login...");
                window.location.href = config.loginUrl;
            } else {
                alert("Password Salah!");
            }
        } finally {
            this.isPromptOpen = false;
        }
    }
};

// Fungsi Global untuk Tombol "Saya Mengerti" pada Modal
window.tutupPeringatan = () => Proctor.tutupPeringatan();

// Inisialisasi Otomatis saat DOM Siap
document.addEventListener('DOMContentLoaded', () => Proctor.init());
