<div align="center">

# GeniusGrid Smarthouse

Dashboard monitoring listrik dan keamanan rumah pintar berbasis ESP32-S3 + Supabase.
Pantau konsumsi daya real-time, kendalikan relay, dan dapatkan rekomendasi jadwal otomatis
langsung dari browser — tanpa konfigurasi server.

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/secondniceswan/smarthouse-BYOC)

</div>

---

## Branches

| Branch | Isi |
|---|---|
| `main` | Dashboard Supabase BYOC — firmware, API, dan dashboard ini |
| `simulator` | Simulator browser & Wokwi — visualisasi rangkaian tanpa hardware nyata |

---

## Fitur

- **Monitoring real-time** — daya, energi, suhu, dan status relay diperbarui setiap 3 detik
- **Kendali relay** — nyalakan/matikan perangkat individual atau semua sekaligus dari dashboard
- **Deteksi kehadiran** — dua sensor HC-SR04 di pintu mencatat masuk/keluar penghuni secara otomatis
- **Rekomendasi cerdas** — analisa 30 hari histori untuk mendeteksi jam boros daya saat rumah kosong, lalu saran jadwal konkret
- **Jadwal otomatis** — atur waktu nyala/mati per relay per hari; dieksekusi langsung oleh ESP32-S3
- **Notifikasi Telegram** — alert kehadiran penghuni dan rekomendasi hemat energi ke chat Telegram
- **Grafik historis** — tren daya per rangkaian, energi harian 30 hari, suhu 24 jam
- **Estimasi tagihan** — kalkulasi biaya real-time dan proyeksi akhir bulan berdasarkan tarif kWh

---

## Arsitektur

```
ESP32-S3 (firmware)
  ├── Baca sensor arus (CD4051 + ACS712)  →  POST power_readings ke Supabase
  ├── Baca sensor suhu (DHT11)            →  disertakan di tiap reading
  ├── Baca HC-SR04 (luar + dalam pintu)   →  POST occupancy ke Supabase
  ├── Poll tabel circuits + schedules     →  eksekusi relay on/off setiap 3 detik
  └── Kirim notifikasi langsung ke Telegram (tanpa backend)

Browser (Dashboard)
  ├── Kredensial Supabase tersimpan di localStorage
  ├── Fetch langsung ke Supabase REST API  →  polling setiap 3 detik
  └── Tombol Analisa  →  POST /api/recommendations (Vercel)
            ├── Tarik 30 hari power_readings + occupancy dari Supabase user
            ├── Hitung jam relay menyala saat rumah kosong per circuit
            ├── Insert rekomendasi jadwal ke Supabase
            └── POST /api/telegram-notify (jika Telegram dikonfigurasi)
```

---

## Stack

| Lapisan | Teknologi |
|---|---|
| Firmware | C++ (Arduino framework), ESP32-S3 |
| Database | Supabase (PostgreSQL + REST API) |
| Dashboard | HTML + CSS + Vanilla JS |
| Serverless | Vercel Functions (Node.js ES Module) |
| Grafik | Chart.js 4 + chartjs-adapter-date-fns |

---

## Hardware

| Komponen | Qty | Fungsi |
|---|---|---|
| ESP32-S3 Dev Module | 1 | Mikrokontroler utama |
| ACS712 (5A atau 20A) | 1 | Sensor arus AC |
| ZMPT101B | 1 | Sensor tegangan AC |
| CD4051 | 1 | Multiplexer ADC 8-channel |
| Modul relay 5V | 1 | Switching beban AC |
| DHT11 | 1 | Sensor suhu & kelembaban |
| HC-SR04 | 2 | Deteksi kehadiran — satu di luar, satu di dalam pintu |
| Resistor, kapasitor | secukupnya | Pembagi tegangan + filter ADC |

---

## Skema Wiring ESP32-S3

### CD4051 (Multiplexer ADC)

```
CD4051          ESP32-S3
─────────────────────────
VCC      →  3.3V
GND      →  GND
COM/OUT  →  GPIO4
S0 (A)   →  GPIO42
S1 (B)   →  GPIO41
S2 (C)   →  GPIO40
INH      →  GND   (always enabled)

Channel input:
  C0  ←  OUT ACS712 (sensor arus)
```

### Sensor Tegangan (ZMPT101B)

```
ZMPT101B       ESP32-S3
────────────────────────
OUT   →  GPIO1 (ADC1)
VCC   →  5V
GND   →  GND
```

> Pasang pembagi tegangan (misalnya 100kΩ + 100kΩ) antara OUT dan GND jika output ZMPT101B melebihi 3.3V.

### Sensor Arus (ACS712)

```
ACS712         CD4051
─────────────────────
OUT   →  Channel C0
VCC   →  5V
GND   →  GND
```

### Relay

```
Modul Relay    ESP32-S3
───────────────────────
IN1   →  GPIO39
VCC   →  5V
GND   →  GND
```

### DHT11

```
DHT11          ESP32-S3
───────────────────────
DATA  →  GPIO5
VCC   →  3.3V
GND   →  GND
```

> Pasang resistor pull-up 10kΩ antara DATA dan VCC.

### HC-SR04 (Deteksi Kehadiran)

Pasang dua sensor di kusen pintu, berhadapan dengan pintu. Sensor A di sisi luar, sensor B di sisi dalam.

```
HC-SR04 A (luar)    ESP32-S3
─────────────────────────────
TRIG  →  GPIO7
ECHO  →  GPIO6
VCC   →  5V
GND   →  GND

HC-SR04 B (dalam)   ESP32-S3
─────────────────────────────
TRIG  →  GPIO9
ECHO  →  GPIO3
VCC   →  5V
GND   →  GND
```

> ECHO HC-SR04 output 5V — pasang pembagi tegangan (1kΩ + 2kΩ) ke input GPIO ESP32-S3 yang toleransi 3.3V.

### Ringkasan Pin

| Komponen | Pin ESP32-S3 |
|---|---|
| CD4051 COM | GPIO4 |
| CD4051 S0 / S1 / S2 | GPIO42 / GPIO41 / GPIO40 |
| Sensor arus (via CD4051 ch.0) | GPIO4 |
| Sensor tegangan (langsung) | GPIO1 |
| Relay 1 | GPIO39 |
| DHT11 DATA | GPIO5 |
| HC-SR04 luar — TRIG / ECHO | GPIO7 / GPIO6 |
| HC-SR04 dalam — TRIG / ECHO | GPIO9 / GPIO3 |

---

## Setup

### 1. Database (Supabase)

1. Buka [supabase.com](https://supabase.com) → **New project**
2. Isi nama project, database password, pilih region terdekat → **Create new project**
3. Tunggu project selesai provisioning (~1–2 menit)
4. Buka **SQL Editor** di sidebar → klik **New query**
5. Copy seluruh isi file `supabase/schema.sql` → paste → klik **Run**
6. Pastikan tidak ada error di output — schema membuat semua tabel, RLS policy, index, dan 1 circuit awal secara otomatis

Ambil dua nilai dari **Settings → API**:
- **Project URL** — contoh: `https://abcdefgh.supabase.co`
- **anon public** key — string panjang berawalan `eyJ`

---

### 2. Telegram Bot (opsional)

Lewati bagian ini jika tidak ingin notifikasi Telegram.

1. Buka Telegram → cari **@BotFather** → kirim `/newbot`
2. Ikuti instruksi — masukkan nama bot dan username bot
3. BotFather akan mengirim **token** berbentuk `1234567890:AAH...` — simpan ini
4. Untuk mendapatkan **Chat ID**:
   - Kirim pesan apapun ke bot yang baru dibuat
   - Buka URL ini di browser (ganti `TOKEN` dengan token bot kamu):<br>
     `https://api.telegram.org/botTOKEN/getUpdates`
   - Temukan nilai `"id"` di dalam `"chat"` — itulah Chat ID kamu

---

### 3. Firmware (ESP32-S3)

1. Install [Arduino IDE](https://www.arduino.cc/en/software)
2. Tambahkan board ESP32: **File → Preferences → Additional boards manager URLs** → tambahkan:<br>
   `https://raw.githubusercontent.com/espressif/arduino-esp32/gh-pages/package_esp32_index.json`
3. **Tools → Board → Boards Manager** → cari `esp32` → install **esp32 by Espressif**
4. Install library: **Sketch → Include Library → Manage Libraries** → cari dan install **DHT sensor library** by Adafruit
5. Buka `sketch/sketch.ino` — edit bagian konfigurasi di atas:

```cpp
static const char WIFI_SSID[]          = "nama-wifi-kamu";
static const char WIFI_PASSWORD[]      = "password-wifi-kamu";
static const char SUPABASE_URL[]       = "https://xxxx.supabase.co";
static const char SUPABASE_ANON_KEY[]  = "eyJ...";
static const char TELEGRAM_BOT_TOKEN[] = "";  // kosongkan jika tidak pakai
static const char TELEGRAM_CHAT_ID[]   = "";  // kosongkan jika tidak pakai
static const char DASHBOARD_URL[]      = "https://url-dashboard-kamu.vercel.app/";
```

6. **Tools → Board** → pilih `ESP32S3 Dev Module`
7. **Tools → Port** → pilih port USB ESP32-S3
8. Klik tombol **Upload** (ikon panah ke kanan) — tunggu hingga muncul "Done uploading"
9. Buka **Serial Monitor** (baud 115200) — pastikan muncul `ESP32-S3 energy monitor started.` dan koneksi WiFi berhasil

---

### 4. Deploy Dashboard (Vercel)

1. Fork repo ini ke akun GitHub kamu
2. Buka [vercel.com](https://vercel.com) → **New Project** → import repo hasil fork
3. Biarkan semua pengaturan default — **tidak perlu set environment variable apapun**
4. Klik **Deploy** — tunggu ~1 menit
5. Vercel akan memberikan URL dashboard, contoh: `https://nama-project.vercel.app`

---

### 5. Konfigurasi di Browser

1. Buka URL dashboard hasil deploy
2. Klik tombol **Setup** di pojok kanan atas
3. Isi form konfigurasi:

| Field | Wajib | Keterangan |
|---|---|---|
| Supabase Project URL | Ya | Contoh: `https://xxxx.supabase.co` |
| Anon Key | Ya | Dari Settings → API → anon public |
| Telegram Bot Token | Tidak | Token dari @BotFather |
| Telegram Chat ID | Tidak | Numeric ID dari langkah setup Telegram |
| URL Dashboard | Tidak | URL Vercel kamu — disertakan di pesan Telegram |

4. Klik **Simpan** — dashboard langsung aktif

Kredensial tersimpan di localStorage browser. Untuk mengubah konfigurasi, klik tombol **Setup** kapan saja.

---

### Jalankan Lokal

```bash
npx vercel dev
```

Atau tanpa serverless function (monitoring dan kendali relay saja):

```bash
python3 -m http.server 8000
# buka http://localhost:8000/supabase-dashboard.html
```

---

## Rekomendasi Cerdas

Klik tombol **Analisa** di bagian Rekomendasi Cerdas untuk menjalankan analisa. Sistem akan:

1. Mengambil 30 hari histori `power_readings` dan `occupancy` dari Supabase
2. Membangun timeline kehadiran penghuni dari event masuk/keluar
3. Mendeteksi interval waktu di mana relay menyala tapi rumah kosong
4. Menghitung estimasi pemborosan (kWh × tariff) per circuit
5. Menentukan jam off/on yang disarankan berdasarkan pola kebiasaan masuk/keluar
6. Menyimpan rekomendasi ke Supabase dan mengirim notifikasi Telegram (jika dikonfigurasi)

Rekomendasi hanya dibuat jika pemborosan melebihi 5 jam dalam 30 hari, dan tidak akan duplikat jika sudah ada rekomendasi aktif untuk relay yang sama dalam 7 hari terakhir.

---

## API Endpoints

Kedua endpoint dijalankan sebagai Vercel Serverless Function.

### `POST /api/recommendations`

```json
{
  "supabaseUrl": "https://xxxx.supabase.co",
  "anonKey": "eyJ...",
  "telegramToken": "opsional",
  "chatId": "opsional",
  "dashboardUrl": "opsional"
}
```

**Response:** `{ "inserted": 2, "skipped": 1 }`

### `POST /api/telegram-notify`

```json
{
  "table": "recommendations",
  "record": { "title": "...", "message": "...", "savings_idr_per_month": 45000 },
  "telegramToken": "...",
  "chatId": "...",
  "dashboardUrl": "..."
}
```

---

## Struktur Repositori

```
smarthouse/
├── sketch/
│   └── sketch.ino              # Firmware ESP32-S3
├── supabase/
│   └── schema.sql              # Tabel, RLS policy, index, seed data
├── api/
│   ├── recommendations.js      # Analisa & generate rekomendasi
│   └── telegram-notify.js      # Kirim notifikasi Telegram
├── supabase-dashboard.html     # Markup dashboard + setup modal
├── supabase-dashboard.css      # Pixel terminal theme
├── supabase-dashboard.js       # State, polling, relay control, charts
├── logo-vector.svg
├── logo.png
└── vercel.json
```
