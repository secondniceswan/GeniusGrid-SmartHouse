# Simulasi Wokwi Monitoring Daya AC ESP32-S3

Simulasi browser dan Wokwi untuk monitoring daya AC ESP32-S3 dengan empat beban yang dikontrol relay. Proyek ini mengukur satu gelombang tegangan bersama ditambah gelombang arus per beban, menghitung daya rata-rata nyata dari sampel instantaneous, melacak energi, dan bisa opsional sinkronisasi pembacaan serta perintah relay melalui Supabase.

> Catatan keamanan: ini simulasi yang aman. Rangkaian Wokwi menggunakan chip sensor kustom dan sinyal level analog; tidak ada tegangan PLN 220V sungguhan yang masuk ke kabel MCU.

Versi ini mengikuti tata letak visual di `circuit_image (1).png`: ESP32-S3 di kiri, CD4051 dekat ESP32, empat cabang AC/beban, satu sensor tegangan ZMPT101B bersama, empat sensor arus model ACS712, dan empat modul relay.

Wokwi tidak menyediakan modul ZMPT101B, ACS712, kipas, atau sumber AC bergaya foto dari tangkapan layar Circuit Designer, sehingga komponen tersebut direpresentasikan sebagai chip kustom Wokwi gratis. Simulasi tetap aman: tidak memasukkan tegangan PLN 220V sungguhan ke kabel analog Wokwi.

## Branches

| Branch | Isi |
|---|---|
| `main` | Dashboard Supabase BYOC (smarthouse) |
| `simulator` | Simulator browser & Wokwi (proyek ini) |

## Fitur

- Firmware ESP32-S3 untuk empat beban relay independen.
- Empat input wall-switch bertegangan rendah di GPIO30–GPIO33 untuk override manual.
- Model multiplexer analog CD4051B untuk channel arus per beban dan satu channel tegangan bersama.
- Chip kustom sensor tegangan model ZMPT101B dan sensor arus model ACS712 per beban.
- Perhitungan daya nyata dari `Pavg = rata-rata(V(t) * I(t))`.
- Jendela sampling 3 detik per beban, diukur secara bergiliran.
- Simulator browser dengan kabel yang bisa diseret, kontrol relay, grafik gelombang, dan grafik Pavg.
- Viewer browser 3D WebGL dengan empat pod beban susunan 2x2, grup perangkat kipas/saklar rumahan yang lebih besar, saklar 3D yang bisa diklik, jalur kabel pin-ke-pin di bawah papan dengan tikungan halus, dan sorotan kabel yang bisa diklik.
- Dashboard Supabase opsional untuk pembacaan live dan kontrol relay.

## Mulai Cepat

Jalankan simulator browser secara lokal:

```bash
python3 -m http.server 8000
```

Buka:

```text
http://127.0.0.1:8000/web-simulator.html
```

Simulator web terbuka dalam mode 3D secara default. Gunakan tombol `2D` di bar atas untuk kembali ke tampilan kabel yang bisa diedit, atau `3D` untuk kembali ke viewer WebGL bergaya CRUMB. Aset 3D bawaan dan catatan library ada di `assets/3d/ATTRIBUTION.md`.

Untuk dashboard Supabase:

```text
http://127.0.0.1:8000/supabase-dashboard.html
```

## File yang Digunakan Pada Tata Letak Referensi

- `sketch.ino` — Firmware ESP32-S3 untuk empat beban yang dikontrol relay.
- `diagram.json` — Tata letak Wokwi yang disesuaikan dengan gambar referensi.
- `cd4051b.chip.c/json` — Model multiplexer analog CD4051B.
- `zmpt101b.chip.c/json` — Output sensor tegangan model ZMPT101B 0–5V.
- `acs712.chip.c/json` — Output sensor arus model ACS712 0–5V.
- `ac-main.chip.c/json` — Sumber AC L/N visual dan sinyal status relay.
- `fan-load.chip.c/json` — Endpoint kipas/beban visual.
- `supabase-dashboard.html/css/js` — Dashboard browser sederhana untuk pembacaan Supabase dan kontrol relay.
- `supabase/schema.sql` — Tabel Supabase, index, kebijakan RLS, dan baris circuit awal.

`ac-power-source.chip.c/json` adalah sumber simulator kompak yang lebih lama dan sudah tidak digunakan oleh diagram gambar referensi.

## Cara Menjalankan di Wokwi

1. Buka https://wokwi.com/projects/new/esp32-s3
2. Ganti `sketch.ino` yang dihasilkan dengan `sketch.ino` lokal.
3. Ganti `diagram.json` yang dihasilkan dengan `diagram.json` lokal.
4. Tambahkan pasangan file chip kustom ini sebagai tab Wokwi:
   - `cd4051b.chip.json`
   - `cd4051b.chip.c`
   - `zmpt101b.chip.json`
   - `zmpt101b.chip.c`
   - `acs712.chip.json`
   - `acs712.chip.c`
   - `ac-main.chip.json`
   - `ac-main.chip.c`
   - `fan-load.chip.json`
   - `fan-load.chip.c`
5. Jika Wokwi otomatis menambahkan blok chip kustom tambahan yang tidak terhubung saat kamu membuat file chip, hapus blok duplikat tersebut dari diagram.
6. Mulai simulasi dan buka Serial Monitor.

Perintah serial:

- `on` — aktifkan semua beban.
- `off` — matikan semua beban.
- `toggle` — toggle semua beban.
- `on1`, `off1`, `toggle1` — kontrol beban 1.
- `on2`, `off2`, `toggle2` — kontrol beban 2.
- `on3`, `off3`, `toggle3` — kontrol beban 3.
- `on4`, `off4`, `toggle4` — kontrol beban 4.
- `reset` — reset penghitung Wh/kWh.

## Dashboard Supabase

Proyek ini mendukung loop Supabase opsional:

1. ESP32/Wokwi mengirim setiap pengukuran beban ke `power_readings`.
2. Dashboard membaca pengukuran terbaru per `relay_index`.
3. Dashboard memperbarui `circuits.relay_on` saat kamu menyalakan/mematikan relay.
4. ESP32/Wokwi melakukan polling `circuits` dan menerapkan status relay ke GPIO39/GPIO38/GPIO37/GPIO35.

Setup:

1. Buat proyek Supabase.
2. Buka SQL editor Supabase dan jalankan `supabase/schema.sql`.
3. Di `sketch.ino`, atur:
   - `ENABLE_SUPABASE = true`
   - `SUPABASE_URL = "https://your-project-id.supabase.co"`
   - `SUPABASE_ANON_KEY = "your anon public key"`
4. Jalankan simulasi Wokwi.
5. Sajikan folder ini secara lokal:

```bash
python3 -m http.server 8000
```

Kemudian buka:

```text
http://127.0.0.1:8000/supabase-dashboard.html
```

Tempel URL Supabase dan anon key yang sama ke dashboard, lalu tekan `Connect`.

Dashboard menampilkan:

- daya aktif per rangkaian/beban,
- akumulasi energi Wh/kWh,
- estimasi biaya per jam dari `power_watts / 1000 * tariff_idr_per_kwh`,
- status relay dan kontrol on/off.

Kebijakan SQL sengaja dibuat permisif untuk demo Wokwi/browser sederhana karena browser dan ESP32 menggunakan anon key. Jangan gunakan kebijakan ini tanpa perubahan untuk perangkat produksi publik.

## Fallback Lokal Tanpa Wokwi

Jika server Wokwi penuh, kamu tetap bisa menguji perintah relay dan output pengukuran bergaya serial secara lokal:

```bash
node local-sim.js
```

Ini tidak mengEmulasi CPU ESP32-S3 atau mesin rangkaian Wokwi. Ini adalah simulasi logika lokal yang mencerminkan perilaku Serial Monitor yang diharapkan, termasuk `on`, `off`, `toggle`, `reset`, perintah per beban seperti `on1` hingga `on4`, dan perintah saklar manual `sw1` hingga `sw4`.

Kamu juga bisa membuka simulator web lokal:

```bash
python3 -m http.server 8000
```

Kemudian buka:

```text
http://127.0.0.1:8000/web-simulator.html
```

Simulator web tetap spesifik untuk proyek ini. Tidak merekayasa balik atau menggantikan mesin MCU/rangkaian Wokwi secara penuh.

## Pengukuran Pavg

Firmware tidak menggunakan power factor sebagai input. Untuk setiap beban, firmware mengambil sampel channel tegangan dan arus selama `SAMPLE_WINDOW_MS = 3000`, mengakumulasi daya instantaneous dengan `P = V(t) * I(t)`, lalu melaporkan:

```text
Pavg = jumlah(P) / sampel
```

Dengan empat beban, loop utama mengukur beban 1 hingga beban 4 masing-masing sekitar 3 detik. Siklus refresh penuh memakan waktu sekitar 12 detik.

Metode ini adalah dasar yang tepat untuk daya nyata selama gelombang tegangan dan arus disampling dengan kalibrasi yang benar dan timing skew minimal.

Perilaku editor di simulator web:

- Seret komponen untuk memindahkannya. Kabel yang ada tetap terhubung ke anchor pin-nya dan segmen endpoint tetap horizontal/vertikal.
- Gunakan `+`, `-`, atau Ctrl + scroll mouse untuk zoom.
- Gunakan `Auto` untuk mereset jarak dan mereroute kabel ke jalur terpisah.
- Setiap kartu beban mengubah nilai resistor kipas; Irms dan Pavg dihitung dari resistansi tersebut.
- Klik tool kabel, klik satu pin, lalu klik pin lain untuk menambah kabel.
- Pin header ESP32 diberi label langsung pada pad papan kuning, dan anchor pin komponen lain ditampilkan saat pengeditan kabel.
- Kabel dirender di belakang komponen.
- Pilih warna kabel dari inspector sebelum menghubungkan pin.
- Klik kabel lalu tekan Delete/Backspace, atau gunakan tombol `x`, untuk menghapusnya.
- Klik kabel untuk menampilkan kotak rute biru kecil di tengah setiap segmen kabel lurus.
- Kabel yang dipilih menampilkan label untuk pin awal dan tujuannya.
- Seret kotak biru untuk memindahkan hanya segmen kabel lurus tersebut.
- Double-click kabel untuk menambah titik rute baru pada kabel tersebut.

## Peta Pin Referensi

- CD4051 COM ADC: GPIO36.
- CD4051 select A/B/C: GPIO42, GPIO41, GPIO40.
- Relay beban 1: GPIO39.
- Relay beban 2: GPIO38.
- Relay beban 3: GPIO37.
- Relay beban 4: GPIO35.
- Wall switch beban 1: GPIO30 dengan `INPUT_PULLUP`.
- Wall switch beban 2: GPIO31 dengan `INPUT_PULLUP`.
- Wall switch beban 3: GPIO32 dengan `INPUT_PULLUP`.
- Wall switch beban 4: GPIO33 dengan `INPUT_PULLUP`.
- CD4051 C0/C1/C2/C3: sensor arus ACS712 untuk beban 1/2/3/4.
- CD4051 C7: satu sensor tegangan ZMPT101B bersama yang digunakan untuk semua beban.

Pin wall-switch hanya input logika. Jangan hubungkan kabel saklar 220V langsung ke ESP32. Gunakan kontak tegangan rendah terisolasi, optocoupler, atau modul AC-detect. Dalam firmware, ketika input wall-switch berubah dan relay-nya telah dimatikan oleh sistem, kode menyalakan kembali jalur relay tersebut agar pengguna bisa memulihkan lampu secara manual dari saklar fisik.

Penting: GPIO36 digunakan karena muncul di `circuit_image (1).png`. Pada hardware ESP32-S3 nyata, pin berkemampuan ADC adalah GPIO1–GPIO20. Jika simulasi atau hardware terus membaca nol dari GPIO36, pindahkan CD4051 COM dan `PIN_ADC_MUX` ke pin ADC seperti GPIO4 atau GPIO5.

## Model Kalibrasi

Model default menggunakan:

- 220V RMS PLN direpresentasikan sebagai 0,80V RMS di sekitar bias ADC 2,5V.
- Sensor arus direpresentasikan sebagai 0,08V RMS per ampere di sekitar bias yang sama.
- Gelombang sensor arus dihasilkan dari nilai resistor kipas dan tetap sefasa dengan gelombang tegangan; tidak ada input power factor yang digunakan.
- Empat beban yang dikontrol relay.

Untuk hardware nyata, kalibrasi ulang `ADC_REF_VOLTS`, `VOLTAGE_SENSOR_RMS_AT_220V`, dan `CURRENT_SENSOR_RMS_VOLTS_PER_AMP` di `sketch.ino` berdasarkan jangkauan ADC aktual, penguatan trim-pot ZMPT101B, dan kalibrasi sensor arus.
