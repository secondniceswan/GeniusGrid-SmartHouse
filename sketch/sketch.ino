#include <Arduino.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <DHT.h>
#include <time.h>

// =========================
// Hardware map (ESP32-S3)
// =========================
// CD4051:
//   COM  -> GPIO4 (ADC)
//   S0   -> GPIO42
//   S1   -> GPIO41
//   S2   -> GPIO40
// Channels:
//   C0 = Current sensor load
//
// Voltage sensor:
//   OUT -> GPIO1 (ADC1, direct to ESP, not through CD4051)
//
// Relays:
//   Relay/LED indikator -> GPIO39
//
// DHT11:
//   DATA -> GPIO5
//
// Ultrasonic (HC-SR04):
//   Sensor A (outside) : TRIG GPIO7,  ECHO GPIO6
//   Sensor B (inside)  : TRIG GPIO9,  ECHO GPIO3

static const uint8_t LOAD_COUNT = 1;
static const uint8_t PIN_ADC_MUX = 4;
static const uint8_t PIN_ADC_VOLTAGE = 1;
static const uint8_t PIN_MUX_A = 42;
static const uint8_t PIN_MUX_B = 41;
static const uint8_t PIN_MUX_C = 40;
static const uint8_t PIN_RELAY[LOAD_COUNT] = {39};
static const uint8_t PIN_DHT = 5;
static const uint8_t PIN_TRIG_A = 7;
static const uint8_t PIN_ECHO_A = 6;
static const uint8_t PIN_TRIG_B = 9;
static const uint8_t PIN_ECHO_B = 3;

static const uint8_t MUX_CH_CURRENT[LOAD_COUNT] = {0};

// =========================
// Sampling + calibration
// =========================
static const uint32_t SAMPLE_WINDOW_MS = 5000;
static const uint32_t SAMPLE_INTERVAL_US = 0;
static const float GRID_VRMS = 220.0f;
static const float PF_KIPAS   = 0.75f;
static const float PF_KULKAS  = 0.75f;
static const float PF_LAMPU   = 0.90f;
static const float PF_LAINNYA = 0.85f;
static float circuitPowerFactor[LOAD_COUNT];
static const float ADC_REF_V = 5.0f;
static const float ADC_MAX = 4095.0f;
static const float SENSOR_BIAS_V = 2.5f;
static const float VOLTAGE_SENSOR_RMS_AT_220V = 0.80f;
static const float CURRENT_SENSOR_RMS_V_PER_AMP = 0.08f;

// =========================
// Cloud config
// =========================
static const char WIFI_SSID[] = "Xiaomi 15T Pro";
static const char WIFI_PASSWORD[] = "00000000";

static const bool ENABLE_SUPABASE = true;
static const char SUPABASE_URL[] = "https://seehnozxikibhxkvvwgs.supabase.co";
static const char SUPABASE_ANON_KEY[] = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNlZWhub3p4aWtpYmh4a3Z2d2dzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc5NjA3OTcsImV4cCI6MjA5MzUzNjc5N30.YMWUbi2csPkihlNimoWH2HFEOEiuqyQvsVo6mi3VuCE";
static const uint32_t SUPABASE_RELAY_POLL_MS = 3000;
static const long TZ_OFFSET_SECONDS = 7L * 3600L;  // WIB
static const long DST_OFFSET_SECONDS = 0;

// Telegram direct from ESP (no cron)
static const bool ENABLE_TELEGRAM = true;
static const bool ENABLE_TELEGRAM_CONTROL = false;
static const char TELEGRAM_BOT_TOKEN[] = "8659498295:AAHVgtDiliM6ueJA54bFhyAQouoztiFM-yw";
static const char TELEGRAM_CHAT_ID[] = "1684241732";  // numeric chat id as string
static const uint32_t TELEGRAM_POLL_MS = 3500;
static const char DASHBOARD_URL[] = "https://wokwo-simulator.vercel.app/";
static const uint32_t DISTANCE_POLL_MS = 60;
static const uint32_t DHT_POLL_MS = 2000;
static const float DIST_TRIGGER_CM = 60.0f;
static const uint32_t OCCUPANCY_SEQUENCE_WINDOW_MS = 2500;
static const uint32_t OCCUPANCY_EVENT_COOLDOWN_MS = 1500;

struct Measurement {
  float vrms;
  float irms;
  float pavg;
  float va;
  uint32_t samples;
  uint32_t elapsedMs;
};

static DHT dht(PIN_DHT, DHT11);
static WiFiClientSecure tlsClient;
static bool relayOn[LOAD_COUNT] = {true};
static float energyWh[LOAD_COUNT] = {0.0f};
static uint8_t currentLoad = 0;
static uint32_t lastSupabaseRelayPoll = 0;
static uint32_t lastTelegramPoll = 0;
static int64_t telegramOffset = 0;
static float lastTempC = NAN;
static int occupantCount = 0;
static bool homeOccupied = false;
static uint32_t lastDistancePoll = 0;
static uint32_t lastOccupancyEventMs = 0;
static bool prevDetectedA = false;
static bool prevDetectedB = false;
static uint8_t firstSensor = 0;  // 0 none, 1 A, 2 B
static uint32_t firstSensorAtMs = 0;
static float lastDistA = 999.0f;
static float lastDistB = 999.0f;
static uint32_t lastSupabaseFailNotifyMs = 0;
static uint32_t lastDhtPollMs = 0;
static bool ntpConfigured = false;

static float adcToVolt(int raw) {
  return (raw * ADC_REF_V) / ADC_MAX;
}

static bool wifiNeeded() {
  return ENABLE_SUPABASE || ENABLE_TELEGRAM;
}

static bool ensureWifi() {
  if (!wifiNeeded()) return false;
  if (WiFi.status() == WL_CONNECTED) return true;

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("WiFi connecting");
  uint32_t start = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - start) < 15000) {
    Serial.print(".");
    delay(300);
  }
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println(" failed");
    return false;
  }
  Serial.print(" connected IP=");
  Serial.println(WiFi.localIP());
  return true;
}

static void setMux(uint8_t ch) {
  digitalWrite(PIN_MUX_A, (ch & 0x01) ? HIGH : LOW);
  digitalWrite(PIN_MUX_B, (ch & 0x02) ? HIGH : LOW);
  digitalWrite(PIN_MUX_C, (ch & 0x04) ? HIGH : LOW);
  delayMicroseconds(220);
}

static float readMuxVolt(uint8_t ch) {
  setMux(ch);
  return adcToVolt(analogRead(PIN_ADC_MUX));
}

static void applyRelay(uint8_t idx) {
  if (idx >= LOAD_COUNT) return;
  // Temporary hardware mode: relay is replaced by LED indicator on the same pin.
  // ON  -> LED ON, OFF -> LED OFF.
  digitalWrite(PIN_RELAY[idx], relayOn[idx] ? HIGH : LOW);
}

static void applyAllRelays() {
  for (uint8_t i = 0; i < LOAD_COUNT; i++) applyRelay(i);
}

static String trimSupabaseBase() {
  String base = SUPABASE_URL;
  while (base.endsWith("/")) base.remove(base.length() - 1);
  return base;
}

static int httpSupabase(const String &path, const char *method, const String &body, String *response = nullptr, const char *prefer = nullptr) {
  if (!ENABLE_SUPABASE) return -1;
  if (!ensureWifi()) return -1;

  HTTPClient http;
  http.begin(tlsClient, trimSupabaseBase() + path);
  http.addHeader("apikey", SUPABASE_ANON_KEY);
  http.addHeader("Authorization", String("Bearer ") + SUPABASE_ANON_KEY);
  http.addHeader("Content-Type", "application/json");
  if (prefer != nullptr) http.addHeader("Prefer", prefer);

  int code = -1;
  if (strcmp(method, "GET") == 0) code = http.GET();
  else if (strcmp(method, "POST") == 0) code = http.POST(body);
  else if (strcmp(method, "PATCH") == 0) code = http.sendRequest("PATCH", body);

  if (response != nullptr) *response = http.getString();
  http.end();
  return code;
}

static bool parseBoolField(const String &json, const char *key, bool &out) {
  String p = String("\"") + key + "\":";
  int i = json.indexOf(p);
  if (i < 0) return false;
  int v = i + p.length();
  while (v < (int)json.length() && (json[v] == ' ' || json[v] == '\n' || json[v] == '\r')) v++;
  if (json.startsWith("true", v)) {
    out = true;
    return true;
  }
  if (json.startsWith("false", v)) {
    out = false;
    return true;
  }
  return false;
}

static bool parseIntField(const String &json, const char *key, int &out) {
  String p = String("\"") + key + "\":";
  int i = json.indexOf(p);
  if (i < 0) return false;
  int v = i + p.length();
  while (v < (int)json.length() && (json[v] == ' ' || json[v] == '\n' || json[v] == '\r')) v++;
  int e = v;
  while (e < (int)json.length() && (json[e] == '-' || (json[e] >= '0' && json[e] <= '9'))) e++;
  if (e <= v) return false;
  out = atoi(json.substring(v, e).c_str());
  return true;
}

static bool parseStringField(const String &json, const char *key, String &out) {
  String p = String("\"") + key + "\":\"";
  int i = json.indexOf(p);
  if (i < 0) return false;
  int s = i + p.length();
  int e = s;
  while (e < (int)json.length()) {
    if (json[e] == '"' && json[e - 1] != '\\') break;
    e++;
  }
  if (e <= s) return false;
  out = json.substring(s, e);
  out.replace("\\/", "/");
  out.replace("\\\"", "\"");
  return true;
}

static bool parseInt64Field(const String &json, const char *key, int64_t &out) {
  String p = String("\"") + key + "\":";
  int i = json.indexOf(p);
  if (i < 0) return false;
  int v = i + p.length();
  while (v < (int)json.length() && (json[v] == ' ' || json[v] == '\n' || json[v] == '\r')) v++;
  int e = v;
  while (e < (int)json.length() && (json[e] == '-' || (json[e] >= '0' && json[e] <= '9'))) e++;
  if (e <= v) return false;
  out = atoll(json.substring(v, e).c_str());
  return true;
}

static bool ensureTimeReady() {
  if (!ensureWifi()) return false;
  if (!ntpConfigured) {
    configTime(TZ_OFFSET_SECONDS, DST_OFFSET_SECONDS, "pool.ntp.org", "time.nist.gov", "time.google.com");
    ntpConfigured = true;
  }
  struct tm t;
  return getLocalTime(&t, 1000);
}

static int parseHhMmToMinutes(const String &hhmmss) {
  if (hhmmss.length() < 5) return -1;
  int colon = hhmmss.indexOf(':');
  if (colon <= 0) return -1;
  int hh = hhmmss.substring(0, colon).toInt();
  int mm = hhmmss.substring(colon + 1, colon + 3).toInt();
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return -1;
  return hh * 60 + mm;
}

static bool timeInRangeMinutes(int nowMin, int onMin, int offMin) {
  if (onMin < 0 || offMin < 0) return false;
  if (onMin == offMin) return true;  // 24h
  if (onMin < offMin) return (nowMin >= onMin && nowMin < offMin);
  return (nowMin >= onMin || nowMin < offMin);  // across midnight
}

static float readDistanceCm(uint8_t trigPin, uint8_t echoPin) {
  digitalWrite(trigPin, LOW);
  delayMicroseconds(2);
  digitalWrite(trigPin, HIGH);
  delayMicroseconds(10);
  digitalWrite(trigPin, LOW);
  unsigned long durationUs = pulseIn(echoPin, HIGH, 25000UL);
  if (durationUs == 0) return 999.0f;
  return durationUs * 0.0343f * 0.5f;
}

static void postOccupancyToSupabase(const char *eventType) {
  if (!ENABLE_SUPABASE) return;
  String body = "{";
  body += "\"event_type\":\"";
  body += eventType;
  body += "\",\"occupant_count\":";
  body += String(occupantCount);
  body += ",\"distance_a_cm\":";
  body += String(lastDistA, 2);
  body += ",\"distance_b_cm\":";
  body += String(lastDistB, 2);
  body += "}";
  int code = httpSupabase("/rest/v1/occupancy", "POST", body, nullptr, "return=minimal");
  if (code < 200 || code >= 300) {
    Serial.printf("Supabase occupancy POST failed: HTTP %d\n", code);
    if (ENABLE_TELEGRAM && (millis() - lastSupabaseFailNotifyMs) > 5UL * 60UL * 1000UL) {
      sendTelegram(String("Warning: gagal kirim occupancy ke Supabase (HTTP ") + String(code) + ")");
      lastSupabaseFailNotifyMs = millis();
    }
  }
}

static void emitOccupancyStatusIfChanged() {
  const bool occupiedNow = occupantCount > 0;
  if (occupiedNow == homeOccupied) return;
  homeOccupied = occupiedNow;
  postOccupancyToSupabase("present");
  if (ENABLE_TELEGRAM) {
    if (homeOccupied) sendTelegram(String("🏠 Status rumah: ADA ORANG (") + String(occupantCount) + ")");
    else sendTelegram("🏠 Status rumah: KOSONG");
  }
}

static void processOccupancyLogic(bool hitA, bool hitB) {
  uint32_t now = millis();
  if (firstSensor != 0 && (now - firstSensorAtMs) > OCCUPANCY_SEQUENCE_WINDOW_MS) {
    firstSensor = 0;
  }

  bool edgeA = hitA && !prevDetectedA;
  bool edgeB = hitB && !prevDetectedB;

  if (edgeA) {
    if (firstSensor == 2 && (now - firstSensorAtMs) <= OCCUPANCY_SEQUENCE_WINDOW_MS) {
      if ((now - lastOccupancyEventMs) > OCCUPANCY_EVENT_COOLDOWN_MS) {
        occupantCount = max(0, occupantCount - 1);
        lastOccupancyEventMs = now;
        Serial.printf("Occupancy EXIT, count=%d\n", occupantCount);
        emitOccupancyStatusIfChanged();
      }
      firstSensor = 0;
    } else {
      firstSensor = 1;
      firstSensorAtMs = now;
    }
  }

  if (edgeB) {
    if (firstSensor == 1 && (now - firstSensorAtMs) <= OCCUPANCY_SEQUENCE_WINDOW_MS) {
      if ((now - lastOccupancyEventMs) > OCCUPANCY_EVENT_COOLDOWN_MS) {
        occupantCount++;
        lastOccupancyEventMs = now;
        Serial.printf("Occupancy ENTER, count=%d\n", occupantCount);
        emitOccupancyStatusIfChanged();
      }
      firstSensor = 0;
    } else {
      firstSensor = 2;
      firstSensorAtMs = now;
    }
  }

  prevDetectedA = hitA;
  prevDetectedB = hitB;
}

static void pollOccupancySensors() {
  uint32_t now = millis();
  if ((now - lastDistancePoll) < DISTANCE_POLL_MS) return;
  lastDistancePoll = now;

  lastDistA = readDistanceCm(PIN_TRIG_A, PIN_ECHO_A);
  lastDistB = readDistanceCm(PIN_TRIG_B, PIN_ECHO_B);
  bool hitA = lastDistA > 1.0f && lastDistA <= DIST_TRIGGER_CM;
  bool hitB = lastDistB > 1.0f && lastDistB <= DIST_TRIGGER_CM;
  processOccupancyLogic(hitA, hitB);
}

static void patchCircuitRelay(uint8_t relayIndex) {
  String body = "{\"relay_on\":";
  body += relayOn[relayIndex - 1] ? "true" : "false";
  body += ",\"command_nonce\":";
  body += String((unsigned long long)millis());
  body += "}";
  httpSupabase("/rest/v1/circuits?relay_index=eq." + String(relayIndex), "PATCH", body, nullptr, "return=minimal");
}

static void pollRelayFromSupabase() {
  if (!ENABLE_SUPABASE) return;
  if (millis() - lastSupabaseRelayPoll < SUPABASE_RELAY_POLL_MS) return;
  lastSupabaseRelayPoll = millis();

  struct tm nowTm{};
  bool hasNow = ensureTimeReady() && getLocalTime(&nowTm, 500);
  int nowMinute = hasNow ? (nowTm.tm_hour * 60 + nowTm.tm_min) : -1;
  int dayBit = hasNow ? ((nowTm.tm_wday + 6) % 7) : -1;  // Mon=0 ... Sun=6

  for (uint8_t idx = 1; idx <= LOAD_COUNT; idx++) {
    String circuitRes;
    int code = httpSupabase("/rest/v1/circuits?select=relay_on,mode,temp_threshold_c,circuit_type&relay_index=eq." + String(idx) + "&limit=1", "GET", "", &circuitRes);
    if (code < 200 || code >= 300) continue;

    bool manualRelay = relayOn[idx - 1];
    parseBoolField(circuitRes, "relay_on", manualRelay);
    String mode = "manual";
    parseStringField(circuitRes, "mode", mode);
    String circuitType = "lainnya";
    parseStringField(circuitRes, "circuit_type", circuitType);
    if      (circuitType == "kipas")  circuitPowerFactor[idx-1] = PF_KIPAS;
    else if (circuitType == "kulkas") circuitPowerFactor[idx-1] = PF_KULKAS;
    else if (circuitType == "lampu")  circuitPowerFactor[idx-1] = PF_LAMPU;
    else                               circuitPowerFactor[idx-1] = PF_LAINNYA;

    bool desired = manualRelay;
    if (mode == "schedule") {
      String schedRes;
      int sc = httpSupabase("/rest/v1/schedules?select=enabled,on_time,off_time,days_mask&relay_index=eq." + String(idx) + "&enabled=eq.true&limit=1", "GET", "", &schedRes);
      if (sc >= 200 && sc < 300 && hasNow) {
        String onTime, offTime;
        int mask = 0;
        if (parseStringField(schedRes, "on_time", onTime) && parseStringField(schedRes, "off_time", offTime) && parseIntField(schedRes, "days_mask", mask)) {
          bool dayEnabled = (mask & (1 << dayBit)) != 0;
          int onMin = parseHhMmToMinutes(onTime);
          int offMin = parseHhMmToMinutes(offTime);
          desired = dayEnabled && timeInRangeMinutes(nowMinute, onMin, offMin);
        } else {
          desired = false;
        }
      }
    } else if (mode == "auto") {
      // Auto tetap bisa dikontrol dari web dengan update circuits.relay_on.
      desired = manualRelay;
    }

    if (desired != relayOn[idx - 1]) {
      relayOn[idx - 1] = desired;
      applyRelay(idx - 1);
      Serial.printf("SYNC relay %u -> %s\n", idx, desired ? "ON" : "OFF");
      notifyRelayChange(idx - 1);
      patchCircuitRelay(idx);
    }
  }
}

static void postReadingToSupabase(uint8_t loadIndex, const Measurement &m, float tempC) {
  if (!ENABLE_SUPABASE) return;
  float tariff = 1444.70f;
  float costPerHour = (m.pavg / 1000.0f) * tariff;

  String body = "{";
  body += "\"relay_index\":" + String(loadIndex + 1);
  body += ",\"voltage_rms\":" + String(m.vrms, 2);
  body += ",\"current_rms\":" + String(m.irms, 4);
  body += ",\"power_watts\":" + String(m.pavg, 3);
  body += ",\"apparent_va\":" + String(m.va, 3);
  body += ",\"power_factor\":" + String((m.va > 0.01f) ? (m.pavg / m.va) : 0.0f, 4);
  body += ",\"energy_wh\":" + String(energyWh[loadIndex], 6);
  body += ",\"relay_on\":" + String(relayOn[loadIndex] ? "true" : "false");
  body += ",\"estimated_cost_idr_per_hour\":" + String(costPerHour, 2);
  if (!isnan(tempC)) body += ",\"temperature_c\":" + String(tempC, 2);
  body += "}";

  int code = httpSupabase("/rest/v1/power_readings", "POST", body, nullptr, "return=minimal");
  if (code < 200 || code >= 300) {
    Serial.printf("Supabase POST failed: HTTP %d\n", code);
    if (ENABLE_TELEGRAM && (millis() - lastSupabaseFailNotifyMs) > 5UL * 60UL * 1000UL) {
      sendTelegram(String("Warning: gagal kirim power_readings ke Supabase (HTTP ") + String(code) + ")");
      lastSupabaseFailNotifyMs = millis();
    }
  }
}

static String urlEncode(const String &src) {
  const char hex[] = "0123456789ABCDEF";
  String out;
  out.reserve(src.length() * 3);
  for (size_t i = 0; i < src.length(); i++) {
    char c = src[i];
    if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_' || c == '.' || c == '~') {
      out += c;
    } else {
      out += '%';
      out += hex[(c >> 4) & 0x0F];
      out += hex[c & 0x0F];
    }
  }
  return out;
}

static void sendTelegram(const String &msg) {
  if (!ENABLE_TELEGRAM) return;
  if (!ensureWifi()) return;
  if (String(TELEGRAM_BOT_TOKEN).indexOf("paste-") >= 0) return;
  if (String(TELEGRAM_CHAT_ID).indexOf("paste-") >= 0) return;

  HTTPClient http;
  String url = String("https://api.telegram.org/bot") + TELEGRAM_BOT_TOKEN + "/sendMessage";
  http.begin(tlsClient, url);
  http.addHeader("Content-Type", "application/x-www-form-urlencoded");
  String full = msg;
  if (strlen(DASHBOARD_URL) > 8) {
    full += "\nDashboard: ";
    full += DASHBOARD_URL;
  }
  String body = "chat_id=" + urlEncode(TELEGRAM_CHAT_ID) + "&text=" + urlEncode(full);
  int code = http.POST(body);
  if (code < 200 || code >= 300) {
    Serial.printf("Telegram send failed: HTTP %d\n", code);
  }
  http.end();
}

static void notifyRelayChange(uint8_t idx) {
  String msg = "Relay ";
  msg += String(idx + 1);
  msg += relayOn[idx] ? " ON" : " OFF";
  sendTelegram(msg);
}

static void processTelegramCommand(const String &text) {
  String cmd = text;
  cmd.trim();
  cmd.toLowerCase();

  if (cmd == "/on" || cmd == "on") {
    relayOn[0] = true;
    applyAllRelays();
    patchCircuitRelay(1);
    sendTelegram("Relay ON");
    return;
  }
  if (cmd == "/off" || cmd == "off") {
    relayOn[0] = false;
    applyAllRelays();
    patchCircuitRelay(1);
    sendTelegram("Relay OFF");
    return;
  }
  if (cmd == "/on1" || cmd == "on1") {
    relayOn[0] = true;
    applyRelay(0);
    patchCircuitRelay(1);
    notifyRelayChange(0);
    return;
  }
  if (cmd == "/off1" || cmd == "off1") {
    relayOn[0] = false;
    applyRelay(0);
    patchCircuitRelay(1);
    notifyRelayChange(0);
    return;
  }
  if (cmd == "/status" || cmd == "status") {
    String msg = "Status:\n";
    msg += "R1=";
    msg += relayOn[0] ? "ON" : "OFF";
    if (!isnan(lastTempC)) {
      msg += "\nTemp=" + String(lastTempC, 1) + "C";
    }
    sendTelegram(msg);
    return;
  }
  if (cmd == "/help" || cmd == "help") {
    sendTelegram("Cmd: /on /off /on1 /off1 /status");
  }
}

static void pollTelegramCommands() {
  if (!ENABLE_TELEGRAM || !ENABLE_TELEGRAM_CONTROL) return;
  if (millis() - lastTelegramPoll < TELEGRAM_POLL_MS) return;
  lastTelegramPoll = millis();
  if (!ensureWifi()) return;
  if (String(TELEGRAM_BOT_TOKEN).indexOf("paste-") >= 0) return;

  HTTPClient http;
  String url = String("https://api.telegram.org/bot") + TELEGRAM_BOT_TOKEN + "/getUpdates?timeout=0&limit=5&offset=" + String(telegramOffset);
  http.begin(tlsClient, url);
  int code = http.GET();
  if (code < 200 || code >= 300) {
    http.end();
    return;
  }

  String body = http.getString();
  http.end();

  int cursor = 0;
  while (true) {
    int updPos = body.indexOf("\"update_id\":", cursor);
    if (updPos < 0) break;
    int updStart = updPos + 12;
    int updEnd = updStart;
    while (updEnd < (int)body.length() && (body[updEnd] == '-' || (body[updEnd] >= '0' && body[updEnd] <= '9'))) updEnd++;
    int64_t updId = atoll(body.substring(updStart, updEnd).c_str());
    if (updId >= telegramOffset) telegramOffset = updId + 1;

    int textPos = body.indexOf("\"text\":\"", updEnd);
    if (textPos < 0) {
      cursor = updEnd;
      continue;
    }
    int textStart = textPos + 8;
    int textEnd = textStart;
    while (textEnd < (int)body.length()) {
      if (body[textEnd] == '"' && body[textEnd - 1] != '\\') break;
      textEnd++;
    }
    String text = body.substring(textStart, textEnd);
    text.replace("\\/", "/");
    text.replace("\\n", " ");
    text.replace("\\\"", "\"");
    processTelegramCommand(text);
    cursor = textEnd;
  }
}

static void backgroundTasks() {
  parseSerialCommand();
  pollRelayFromSupabase();
  pollTelegramCommands();
  pollOccupancySensors();
}

static Measurement measureLoad(uint8_t loadIndex) {
  Measurement m{};
  const uint32_t start = millis();
  float sumV2 = 0.0f;
  float sumI2 = 0.0f;
  uint32_t samples = 0;

  while ((millis() - start) < SAMPLE_WINDOW_MS) {
    backgroundTasks();

    float vSensor = adcToVolt(analogRead(PIN_ADC_VOLTAGE)) - SENSOR_BIAS_V;
    float vGrid   = vSensor * (GRID_VRMS / VOLTAGE_SENSOR_RMS_AT_220V);

    float iSensor = readMuxVolt(MUX_CH_CURRENT[loadIndex]) - SENSOR_BIAS_V;
    float iGrid   = iSensor / CURRENT_SENSOR_RMS_V_PER_AMP;

    if (!relayOn[loadIndex]) { vGrid = 0.0f; iGrid = 0.0f; }

    sumV2 += vGrid * vGrid;
    sumI2 += iGrid * iGrid;
    samples++;
    if (SAMPLE_INTERVAL_US > 0) delayMicroseconds(SAMPLE_INTERVAL_US);
  }

  m.samples  = samples;
  m.elapsedMs = millis() - start;
  if (samples > 0) {
    m.vrms = sqrtf(sumV2 / samples);
    m.irms = sqrtf(sumI2 / samples);
    m.va   = m.vrms * m.irms;
    m.pavg = m.va * circuitPowerFactor[loadIndex];
  }
  return m;
}

static void printMeasurement(uint8_t idx, const Measurement &m) {
  Serial.printf("LOAD%u Vrms=%.2fV Irms=%.3fA Pavg=%.2fW VA=%.2f Wh=%.5f kWh=%.8f Samples=%lu Relay=%s\n",
                idx + 1, m.vrms, m.irms, m.pavg, m.va, energyWh[idx], energyWh[idx] / 1000.0f,
                (unsigned long)m.samples, relayOn[idx] ? "ON" : "OFF");
}

static void parseSerialCommand() {
  if (!Serial.available()) return;
  String cmd = Serial.readStringUntil('\n');
  cmd.trim();
  cmd.toLowerCase();

  if (cmd == "on") {
    relayOn[0] = true;
    applyAllRelays();
    patchCircuitRelay(1);
  } else if (cmd == "off") {
    relayOn[0] = false;
    applyAllRelays();
    patchCircuitRelay(1);
  } else if (cmd == "on1") {
    relayOn[0] = true;
    applyRelay(0);
    patchCircuitRelay(1);
  } else if (cmd == "off1") {
    relayOn[0] = false;
    applyRelay(0);
    patchCircuitRelay(1);
  } else if (cmd == "reset") {
    energyWh[0] = 0.0f;
  } else if (cmd == "status") {
    Serial.printf("Relay1=%s Temp=%.1fC\n", relayOn[0] ? "ON" : "OFF", lastTempC);
  } else if (cmd == "help") {
    Serial.println("Commands: on off on1 off1 reset status");
  }
}

void setup() {
  Serial.begin(115200);
  delay(200);

  pinMode(PIN_MUX_A, OUTPUT);
  pinMode(PIN_MUX_B, OUTPUT);
  pinMode(PIN_MUX_C, OUTPUT);
  pinMode(PIN_TRIG_A, OUTPUT);
  pinMode(PIN_ECHO_A, INPUT);
  pinMode(PIN_TRIG_B, OUTPUT);
  pinMode(PIN_ECHO_B, INPUT);
  digitalWrite(PIN_TRIG_A, LOW);
  digitalWrite(PIN_TRIG_B, LOW);
  for (uint8_t i = 0; i < LOAD_COUNT; i++) pinMode(PIN_RELAY[i], OUTPUT);
  applyAllRelays();

  for (uint8_t i = 0; i < LOAD_COUNT; i++) circuitPowerFactor[i] = PF_LAINNYA;
  dht.begin();
  analogReadResolution(12);
  tlsClient.setInsecure();

  ensureWifi();
  homeOccupied = occupantCount > 0;
  postOccupancyToSupabase("present");
  if (ENABLE_TELEGRAM) sendTelegram("ESP32-S3 online. Monitoring aktif.");
  Serial.println("ESP32-S3 energy monitor started.");
  Serial.println("Serial commands: on off on1 off1 reset status help");
}

void loop() {
  backgroundTasks();

  if ((millis() - lastDhtPollMs) >= DHT_POLL_MS) {
    lastDhtPollMs = millis();
    float t = dht.readTemperature();
    if (!isnan(t)) lastTempC = t;
  }

  Measurement m = measureLoad(currentLoad);
  if (relayOn[currentLoad] && m.pavg > 0) {
    energyWh[currentLoad] += m.pavg * (m.elapsedMs / 3600000.0f);
  }
  printMeasurement(currentLoad, m);
  postReadingToSupabase(currentLoad, m, lastTempC);

  if (!isnan(lastTempC) && lastTempC >= 35.0f) {
    static uint32_t lastHotNotify = 0;
    if (millis() - lastHotNotify > 10UL * 60UL * 1000UL) {
      sendTelegram("Peringatan suhu tinggi: " + String(lastTempC, 1) + "C");
      lastHotNotify = millis();
    }
  }

  currentLoad = (currentLoad + 1) % LOAD_COUNT;
}
