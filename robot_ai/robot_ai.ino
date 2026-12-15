
#define LGFX_USE_V1
#include <LovyanGFX.hpp>
#include <WiFi.h>
#include <WebSocketsClient.h>
#include <driver/i2s.h>
#include <esp_heap_caps.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <freertos/stream_buffer.h>

const char*    WIFI_SSID   = "TP-Link_CCD5";
const char*    WIFI_PASS   = "81022861";
const char*    SERVER_IP   = "192.168.1.14"; 
const uint16_t SERVER_PORT = 8765;

#define TOUCH_PIN    9 
#define HOLD_MS      350    
#define SAMPLE_RATE  16000
#define MIC_SHIFT    12    
#define SPK_VOLUME   120      // 0-150 (%), tăng nếu loa nhỏ
#define MAX_REC_MS   12000   // giới hạn mỗi lần nói


// ---------- Chân I2S ----------
#define MIC_PORT I2S_NUM_0
#define SPK_PORT I2S_NUM_1
#define MIC_SCK 5
#define MIC_WS  4
#define MIC_SD  6
#define SPK_BCLK 15
#define SPK_LRC  7
#define SPK_DIN  16

// ---------- Màn hình ----------
class LGFX : public lgfx::LGFX_Device {
  lgfx::Panel_GC9A01 _panel;
  lgfx::Bus_SPI _bus;
public:
  LGFX() {
    {
      auto cfg = _bus.config();
      cfg.spi_host = SPI2_HOST;
      cfg.spi_mode = 0;
      cfg.freq_write = 40000000;
      cfg.pin_sclk = 14;
      cfg.pin_mosi = 13;
      cfg.pin_miso = -1;
      cfg.pin_dc = 12;
      _bus.config(cfg);
      _panel.setBus(&_bus);
    }
    {
      auto cfg = _panel.config();
      cfg.pin_cs = 11;
      cfg.pin_rst = 10;
      cfg.pin_busy = -1;
      cfg.panel_width = 240;
      cfg.panel_height = 240;
      cfg.invert = true;
      _panel.config(cfg);
    }
    setPanel(&_panel);
  }
};
LGFX tft;
LGFX_Sprite spr(&tft);

// ---------- Trạng thái ----------
enum State { ST_IDLE, ST_LISTEN, ST_THINK, ST_SPEAK };
enum Emo : uint8_t {
  E_NEUTRAL, E_HAPPY, E_EXCITED, E_JOYFUL, E_LOVE, E_PROUD, E_RELAXED, E_GRATEFUL, E_PLAYFUL,
  E_SAD, E_ANGRY, E_FURIOUS, E_DISAPPOINTED, E_FRUSTRATED, E_LONELY, E_GUILTY, E_SHY,
  E_CURIOUS, E_CONFUSED, E_SURPRISED, E_THINKING, E_FOCUSED, E_SUSPICIOUS, E_BORED,
  E_SLEEPY, E_SLEEPING, E_TIRED, E_SICK, E_DIZZY, E_WINK, E_WINKING, E_CRYING,
  E_TICKLED, E_COUNT
};

#include "face_params.h"

volatile State state = ST_IDLE;
Emo emo = E_NEUTRAL;
volatile bool doneRx = false;      // server đã gửi "DONE"
volatile bool speakDone = false;   // loa đã phát xong
volatile bool wsOk = false;
uint32_t stateSince = 0, lastAct = 0;
int micLevel = 0;

WebSocketsClient ws;
StreamBufferHandle_t sb;
static StaticStreamBuffer_t sbStruct;

#define SEND_SAMPLES 512
static int16_t sendBuf[SEND_SAMPLES];
static int sendN = 0;

// ============================================================
//  I2S
// ============================================================
void initMic() {
  i2s_config_t c;
  memset(&c, 0, sizeof(c));
  c.mode = (i2s_mode_t)(I2S_MODE_MASTER | I2S_MODE_RX);
  c.sample_rate = SAMPLE_RATE;
  c.bits_per_sample = I2S_BITS_PER_SAMPLE_32BIT;
  c.channel_format = I2S_CHANNEL_FMT_ONLY_LEFT;   // chân L/R của mic nối GND
  c.communication_format = I2S_COMM_FORMAT_STAND_I2S;
  c.intr_alloc_flags = ESP_INTR_FLAG_LEVEL1;
  c.dma_buf_count = 8;
  c.dma_buf_len = 512;
  i2s_driver_install(MIC_PORT, &c, 0, NULL);

  i2s_pin_config_t p;
  memset(&p, 0, sizeof(p));
  p.mck_io_num = I2S_PIN_NO_CHANGE;
  p.bck_io_num = MIC_SCK;
  p.ws_io_num = MIC_WS;
  p.data_out_num = I2S_PIN_NO_CHANGE;
  p.data_in_num = MIC_SD;
  i2s_set_pin(MIC_PORT, &p);
}

void initSpeaker() {
  i2s_config_t c;
  memset(&c, 0, sizeof(c));
  c.mode = (i2s_mode_t)(I2S_MODE_MASTER | I2S_MODE_TX);
  c.sample_rate = SAMPLE_RATE;
  c.bits_per_sample = I2S_BITS_PER_SAMPLE_16BIT;
  c.channel_format = I2S_CHANNEL_FMT_RIGHT_LEFT;
  c.communication_format = I2S_COMM_FORMAT_STAND_I2S;
  c.intr_alloc_flags = ESP_INTR_FLAG_LEVEL1;
  c.dma_buf_count = 6;
  c.dma_buf_len = 256;
  c.tx_desc_auto_clear = true;
  i2s_driver_install(SPK_PORT, &c, 0, NULL);

  i2s_pin_config_t p;
  memset(&p, 0, sizeof(p));
  p.mck_io_num = I2S_PIN_NO_CHANGE;
  p.bck_io_num = SPK_BCLK;
  p.ws_io_num = SPK_LRC;
  p.data_out_num = SPK_DIN;
  p.data_in_num = I2S_PIN_NO_CHANGE;
  i2s_set_pin(SPK_PORT, &p);
}

// ============================================================
//  Task phát âm thanh: lấy PCM từ buffer -> loa
// ============================================================
void playerTask(void*) {
  static int16_t in[520];
  static int16_t out[1040];
  bool hasCarry = false;
  uint8_t carry = 0;

  for (;;) {
    uint8_t* b = (uint8_t*)in;
    size_t off = 0;
    if (hasCarry) { b[0] = carry; off = 1; hasCarry = false; }

    size_t n = xStreamBufferReceive(sb, b + off, 1024, pdMS_TO_TICKS(20));
    if (n == 0) {
      if (off) hasCarry = true;               
      else if (doneRx) { doneRx = false; speakDone = true; }
      continue;
    }

    size_t total = n + off;
    if (total & 1) { carry = b[total - 1]; hasCarry = true; total--; }
    int ns = total / 2;
    if (ns <= 0) continue;

    for (int i = 0; i < ns; i++) {
      int32_t v = (int32_t)in[i] * SPK_VOLUME / 100;
      if (v > 32767) v = 32767;
      if (v < -32768) v = -32768;
      out[2 * i] = out[2 * i + 1] = (int16_t)v;   // mono -> stereo
    }
    size_t w;
    i2s_write(SPK_PORT, out, ns * 4, &w, portMAX_DELAY);
  }
}

// ============================================================
//  WebSocket
// ============================================================
Emo parseEmo(const String& raw) {
  String s = raw;
  s.trim();
  s.toLowerCase();
  if (s == "neutral" || s == "binh_thuong") return E_NEUTRAL;
  if (s == "happy" || s == "vui" || s == "smile" || s == "happiness") return E_HAPPY;
  if (s == "excited" || s == "hao_hung" || s == "hype" || s == "phan_khich") return E_EXCITED;
  if (s == "joyful" || s == "phan_khoi" || s == "vui_suong") return E_JOYFUL;
  if (s == "love" || s == "yeu" || s == "heart" || s == "yeu_thuong" || s == "tri_men") return E_LOVE;
  if (s == "proud" || s == "tu_hao" || s == "kieu_hanh") return E_PROUD;
  if (s == "relaxed" || s == "thu_gian" || s == "thoai_mai") return E_RELAXED;
  if (s == "grateful" || s == "bieu_on" || s == "biet_on" || s == "cam_on") return E_GRATEFUL;
  if (s == "playful" || s == "tinh_nghich" || s == "dem_vui") return E_PLAYFUL;
  if (s == "sad" || s == "buon" || s == "sadness") return E_SAD;
  if (s == "angry" || s == "tuc" || s == "tuc_gian") return E_ANGRY;
  if (s == "furious" || s == "gian_du" || s == "noi_gian") return E_FURIOUS;
  if (s == "disappointed" || s == "that_vong" || s == "chan_nan") return E_DISAPPOINTED;
  if (s == "frustrated" || s == "buc_minh" || s == "met_moi_tinh_than") return E_FRUSTRATED;
  if (s == "lonely" || s == "co_don" || s == "mot_minh") return E_LONELY;
  if (s == "guilty" || s == "toi_loi" || s == "mac_co") return E_GUILTY;
  if (s == "shy" || s == "ngai" || s == "blush") return E_SHY;
  if (s == "curious" || s == "to_mo" || s == "hieu_ky") return E_CURIOUS;
  if (s == "confused" || s == "boi_roi" || s == "confuse") return E_CONFUSED;
  if (s == "surprised" || s == "surprise" || s == "ngac_nhien") return E_SURPRISED;
  if (s == "thinking" || s == "suy_nghi" || s == "dam_me") return E_THINKING;
  if (s == "focused" || s == "tap_trung" || s == "chuyen_tam") return E_FOCUSED;
  if (s == "suspicious" || s == "nghi_ngo" || s == "kha_nghi") return E_SUSPICIOUS;
  if (s == "bored" || s == "chan" || s == "buon_chan") return E_BORED;
  if (s == "sleepy" || s == "buon_ngu") return E_SLEEPY;
  if (s == "sleeping" || s == "dang_ngu" || s == "ngu") return E_SLEEPING;
  if (s == "tired" || s == "met" || s == "met_moi") return E_TIRED;
  if (s == "sick" || s == "om" || s == "kho_chiu") return E_SICK;
  if (s == "dizzy" || s == "chong_mat") return E_DIZZY;
  if (s == "wink" || s == "nhay_mat") return E_WINK;
  if (s == "winking" || s == "nhay_mat_2") return E_WINKING;
  if (s == "crying" || s == "khoc" || s == "khoc_loc" || s == "khoc_lóc") return E_CRYING;
  if (s == "tickled" || s == "bi_choc_gheo" || s == "choc_gheo" || s == "ngai_ngung") return E_TICKLED;
  return E_NEUTRAL;
}

String jsonGet(const String& j, const char* key) {
  int k = j.indexOf(String("\"") + key + "\"");
  if (k < 0) return "";
  int c = j.indexOf(':', k);
  int a = j.indexOf('"', c + 1);
  int b = j.indexOf('"', a + 1);
  if (c < 0 || a < 0 || b < 0) return "";
  return j.substring(a + 1, b);
}

void onWs(WStype_t type, uint8_t* p, size_t len) {
  switch (type) {
    case WStype_CONNECTED:
      wsOk = true;
      Serial.println("WS: da ket noi");
      break;
    case WStype_DISCONNECTED:
      wsOk = false;
      Serial.println("WS: mat ket noi");
      break;
    case WStype_TEXT: {
      char tmp[512];
      size_t n = len < sizeof(tmp) - 1 ? len : sizeof(tmp) - 1;
      memcpy(tmp, p, n);
      tmp[n] = 0;
      String s(tmp);
      if (s == "DONE") {
        doneRx = true;
      } else if (s.startsWith("{")) {
        Serial.println(s);
        emo = parseEmo(jsonGet(s, "emotion"));
        if (state == ST_THINK) { state = ST_SPEAK; stateSince = millis(); }
      }
      break;
    }
    case WStype_BIN: {
      size_t off = 0;
      while (off < len) {
        size_t w = xStreamBufferSend(sb, p + off, len - off, pdMS_TO_TICKS(2000));
        if (w == 0) break;
        off += w;
      }
      break;
    }
    default: break;
  }
}

// ============================================================
//  Ghi âm
// ============================================================
void startRecording() {
  static int32_t tmp[256];
  size_t br;
  do { i2s_read(MIC_PORT, tmp, sizeof(tmp), &br, 0); } while (br > 0);  // bỏ âm thanh cũ
  sendN = 0;
  micLevel = 0;
  state = ST_LISTEN;
  stateSince = millis();
  lastAct = stateSince;
}

void recordPump() {
  static int32_t raw[256];
  size_t br;
  int guard = 0;
  do {
    i2s_read(MIC_PORT, raw, sizeof(raw), &br, 0);
    int n = br / 4;
    long acc = 0;
    for (int i = 0; i < n; i++) {
      int32_t v = raw[i] >> MIC_SHIFT;
      if (v > 32767) v = 32767;
      if (v < -32768) v = -32768;
      sendBuf[sendN++] = (int16_t)v;
      acc += abs(v);
      if (sendN == SEND_SAMPLES) {
        ws.sendBIN((uint8_t*)sendBuf, sizeof(sendBuf));
        sendN = 0;
      }
    }
    if (n) micLevel = acc / n;
  } while (br > 0 && ++guard < 8);
}

void stopRecording() {
  if (sendN > 0) { ws.sendBIN((uint8_t*)sendBuf, sendN * 2); sendN = 0; }
  ws.sendTXT("END");
  doneRx = false;
  state = ST_THINK;
  stateSince = millis();
}

// ============================================================
//  Vẽ mặt
// ============================================================
#define BG 0x0000
#define WHITE 0xFFFF
#define CYAN 0x07FF

// Vành bán nguyệt: smile=true -> nửa dưới (cười), false -> nửa trên (mếu / mắt ^)
void mouthArc(int cx, int cy, int rx, int ry, int th, bool smile, uint16_t c) {
  spr.fillEllipse(cx, cy, rx, ry, c);
  spr.fillEllipse(cx, cy, rx - th, ry - th, BG);
  if (smile) spr.fillRect(cx - rx - 1, cy - ry - 1, 2 * rx + 3, ry + 1, BG);
  else       spr.fillRect(cx - rx - 1, cy, 2 * rx + 3, ry + 2, BG);
}

void drawEye(int cx, int cy, int rx, int ry, uint16_t c, int pr, int gx, int gy) {
  if (ry < 4) { spr.fillRoundRect(cx - rx, cy - 2, 2 * rx, 4, 2, c); return; }
  spr.fillEllipse(cx, cy, rx, ry, c);
  if (ry > 14) {
    spr.fillCircle(cx + gx, cy + gy, pr, BG);
    spr.fillCircle(cx + gx + 4, cy + gy - 4, 3, WHITE);
  }
}

void drawHeart(int cx, int cy, int s, uint16_t c) {
  int r = (int)(s * 0.48f);
  if (r < 1) r = 1;
  spr.fillCircle(cx - (int)(s * 0.42f), cy - (int)(s * 0.22f), r, c);
  spr.fillCircle(cx + (int)(s * 0.42f), cy - (int)(s * 0.22f), r, c);
  spr.fillTriangle(cx - (int)(s * 0.88f), cy - (int)(s * 0.02f),
                   cx + (int)(s * 0.88f), cy - (int)(s * 0.02f),
                   cx, cy + (int)(s * 1.02f), c);
}

float blinkOpen(uint32_t t) {
  static uint32_t nextB = 3000, startB = 0;
  if (t >= nextB) { startB = t; nextB = t + random(2500, 5500); }
  uint32_t d = t - startB;
  if (d < 160) {
    float f = d < 80 ? 1.0f - d / 80.0f : (d - 80) / 80.0f;
    return f < 0.08f ? 0.08f : f;
  }
  return 1.0f;
}

int animType(Emo e) {
  switch (e) {
    case E_DIZZY: return 1;                       // spin
    case E_CRYING: return 2;                      // tears
    case E_EXCITED: case E_SURPRISED: return 3;   // pulse
    case E_HAPPY: case E_JOYFUL: case E_LOVE: case E_PLAYFUL: return 4; // blush
    case E_ANGRY: case E_FURIOUS: case E_FRUSTRATED: return 5; // shake
    case E_SLEEPY: case E_SLEEPING: return 6;      // zzz
    case E_TICKLED: return 7;                      // tickle (ngai nguong, cuoi mim)
    default: return 0;
  }
}

void drawFace() {
  uint32_t t = millis();
  spr.fillScreen(BG);

  Emo shown = emo;
  if (state == ST_IDLE && t - lastAct > 60000) shown = E_SLEEPY;
  if (state == ST_LISTEN || state == ST_THINK) shown = E_NEUTRAL;

  uint16_t ec = (state == ST_LISTEN) ? CYAN : WHITE;
  float open = blinkOpen(t);
  int ex[2] = {78, 162};
  const int ey = 100;

  const FaceP& f = FACE[shown];
  int anim = animType(shown);
  if (state == ST_LISTEN || state == ST_THINK) anim = 0;

  bool tickle = (anim == 7);
  float ticklePh = tickle ? fmodf((float)t, 8000.0f) / 8000.0f : 0.0f;
  bool ticklePeek = tickle && ticklePh >= 0.30f && ticklePh < 0.52f;
  bool tickleShut = tickle && ticklePh >= 0.52f && ticklePh < 0.76f;

  float pulseSc = 1.0f;
  if (anim == 3) pulseSc = 1.0f + 0.08f * sinf(t / 400.0f);

  float blushA = f.blush;
  if (anim == 4) blushA = f.blush * (0.65f + 0.35f * sinf(t / 600.0f));
  else if (tickle) {
    float factor;
    if (ticklePeek) factor = 1.0f;
    else if (tickleShut) factor = 0.90f + 0.10f * sinf(t / 170.0f);
    else factor = 0.75f + 0.25f * sinf(t / 210.0f);
    blushA = f.blush * factor;
    if (blushA > 1.0f) blushA = 1.0f;
  }

  int gX, gY;
  if (anim == 1) { gX = (int)(cosf(t / 250.0f) * 6); gY = (int)(sinf(t / 250.0f) * 5); }
  else if (anim == 5) { gX = (int)(sinf(t / 80.0f) * 4); gY = (int)(sinf(t / 110.0f) * 2); }
  else if (tickle) { gX = (int)(sinf(t / 95.0f) * 2) - 7; gY = 4 + (int)sinf(t / 120.0f); }
  else { gX = (int)(sinf(t / 1700.0f) * f.gazeX); gY = (int)(sinf(t / 2300.0f) * f.gazeY); }
  if (state == ST_THINK) { gX = 10; gY = -12; }

  int pr = f.pupil;
  if (anim == 3) pr = max(3, pr + (int)(sinf(t / 400.0f) * 3));

  for (int i = 0; i < 2; i++) {
    int cx = ex[i];
    bool left = (i == 0);
    uint8_t es = f.eyeStyle;
    if (i == 1 && f.eyeStyleR >= 0) es = (uint8_t)f.eyeStyleR;

    int edy = f.eyeDy;
    if (tickle) {
      edy += (int)roundf(sinf(t / 80.0f + i * 0.8f) * 2.0f);
      if (tickleShut) es = 4;            // nhim mat cuoi khuc khich
    }

    int erx = (int)(f.eyeRx * (anim == 3 ? pulseSc : 1.0f));
    int ery = (int)(f.eyeRy * (anim == 3 ? pulseSc : 1.0f));
    if (erx < 4) erx = 4; if (ery < 4) ery = 4;

    if (es == 1 || es == 4) { // arc ^ / arc u
      int arx = 24, ary = 20, ath = 8;
      if (anim == 3) {
        arx += (int)(sinf(t / 400.0f) * 3);
        ary += (int)(sinf(t / 400.0f) * 3);
        ath += (int)(sinf(t / 400.0f) * 2);
      } else if (tickle) {
        float k = fabsf(sinf(t / 110.0f + i * 0.5f));
        float boost = tickleShut ? 1.6f : 1.0f;
        arx = 23 + (int)roundf(k * 2.0f * boost);
        ary = 18 + (int)roundf(k * 2.0f * boost);
        ath = 8 + (int)roundf(k * boost);
      }
      if (arx < 8) arx = 8; if (ary < 6) ary = 6; if (ath < 2) ath = 2;
      mouthArc(cx, ey + edy, arx, ary, ath, es == 4, ec);
    } else if (es == 2) {     // closed bar
      spr.fillRoundRect(cx - 24, ey + f.eyeDy - 3, 48, 6, 3, ec);
    } else if (es == 3) {     // rect hollow (neutral)
      int phase = (int)(t / 1500) % 4;
      int lx, ly;
      if (phase == 0) { lx = -1; ly = -1; }
      else if (phase == 1) { lx = 1; ly = 1; }
      else if (phase == 2) { lx = -1; ly = 1; }
      else { lx = 1; ly = -1; }
      int ox, oy;
      if (anim == 1) { ox = (int)(cosf(t / 250.0f) * 6); oy = (int)(sinf(t / 250.0f) * 5); }
      else { ox = lx * f.gazeX; oy = ly * f.gazeY; }
      int w = f.eyeRx * 2, h0 = f.eyeRy * 2;
      int h = (int)(h0 * open);
      if (h < 4) h = 4;
      int th = 3, r = 7;
      if (open < 0.3f) {
        mouthArc(cx + ox, ey + oy, 23, 6, 3, false, ec);
      } else {
        spr.fillRoundRect(cx + ox - w/2, ey + oy - h/2, w, h, r, ec);
        int ri = r - th; if (ri < 1) ri = 1;
        spr.fillRoundRect(cx + ox - w/2 + th, ey + oy - h/2 + th, w - 2*th, h - 2*th, ri, BG);
      }
    } else {                  // ellipse
      int erx2 = erx, ery2 = ery, pr2 = pr, gx2 = gX, gy2 = gY;
      int lidD = f.lidDepth;
      if (tickle) {
        if (ticklePeek) {
          // ngai nguong mo mat nhin di
          erx2 = f.eyeRx; if (erx2 < 10) erx2 = 10;
          ery2 = (int)(f.eyeRy * 1.02f);
          gx2 = -11; gy2 = 7;
          lidD -= 4;
        } else {
          // cuoi khuc khich: mat nheo lai
          ery2 = (int)(f.eyeRy * 0.66f); if (ery2 < 8) ery2 = 8;
          gx2 = f.gazeX + (int)roundf(sinf(t / 95.0f) * 2.0f);
          gy2 = f.gazeY;
          pr2 = max(5, f.pupil - 1);
          lidD += 2;
        }
        if (lidD < 3) lidD = 3;
      }
      drawEye(cx, ey + edy, erx2, (int)(ery2 * open), ec, pr2, gx2, gy2);
      int top = ey + edy - f.eyeRy - 2;
      if (f.lid == 1) {
        if (left) spr.fillTriangle(cx - f.eyeRx - 3, top, cx + f.eyeRx + 3, top, cx + f.eyeRx + 3, top + lidD, BG);
        else      spr.fillTriangle(cx - f.eyeRx - 3, top, cx + f.eyeRx + 3, top, cx - f.eyeRx - 3, top + lidD, BG);
      } else if (f.lid == 2) {
        if (left) spr.fillTriangle(cx - f.eyeRx - 3, top, cx + f.eyeRx + 3, top, cx - f.eyeRx - 3, top + lidD, BG);
        else      spr.fillTriangle(cx - f.eyeRx - 3, top, cx + f.eyeRx + 3, top, cx + f.eyeRx + 3, top + lidD, BG);
      }
    }
  }

  // Mieng
  uint16_t pink = spr.color565(230, 70, 90);
  int mx = f.mouthX, my = f.mouthY;
  int mrx = f.mouthRx, mry = f.mouthRy, mth = f.mouthTh, mR = f.mouthR;
  if (anim == 3) { mrx += (int)(sinf(t / 400.0f) * 3); mry += (int)(sinf(t / 400.0f) * 2); mth += (int)(sinf(t / 400.0f) * 2); }
  if (tickle && f.mouthStyle == 0) {
    if (ticklePeek) {
      mrx -= 3; if (mrx < 10) mrx = 10;
      mry -= 2; if (mry < 7) mry = 7;
      my += 1;
    } else if (tickleShut) {
      mrx += 3 + (int)roundf(sinf(t / 120.0f) * 2.0f);
      mry += 2 + (int)roundf(fabsf(sinf(t / 130.0f)) * 2.0f);
      my += (int)roundf(sinf(t / 110.0f));
    } else {
      mrx += (int)roundf(sinf(t / 130.0f) * 1.5f);
      mry += (int)roundf(fabsf(sinf(t / 150.0f)) * 1.5f);
      my += (int)roundf(sinf(t / 105.0f));
    }
  }
  if (mrx < 2) mrx = 2; if (mry < 1) mry = 1; if (mth < 1) mth = 1;

  if (state == ST_SPEAK) {
    int ry = 6 + (int)(fabsf(sinf(t / 110.0f)) * 16);
    spr.fillEllipse(120, 175, 24, ry, pink);
  } else if (state == ST_THINK) {
    int a = (t / 300) % 3;
    for (int k = 0; k < 3; k++) spr.fillCircle(100 + 20 * k, 182, k == a ? 7 : 4, WHITE);
  } else if (state == ST_LISTEN) {
    spr.fillCircle(120, 178, 8, WHITE);
    spr.fillCircle(120, 178, 4, BG);
  } else {
    switch (f.mouthStyle) {
      case 0: mouthArc(mx, my, mrx, mry, mth, true, WHITE); break;
      case 1: mouthArc(mx, my, mrx, mry, mth, false, WHITE); break;
      case 2:
        spr.fillEllipse(mx, my, mrx, mry, WHITE);
        spr.fillEllipse(mx, my, max(1, mrx - mth), max(1, mry - mth), BG); break;
      case 3: {
        int ry = mry + (int)(sinf(t / 600.0f) * 2);
        if (ry < 1) ry = 1;
        spr.fillEllipse(mx, my, mrx, ry, WHITE); break;
      }
      case 5: spr.fillEllipse(mx, my, mrx, mry, pink); break;
      case 6:
        spr.fillCircle(mx, my, mrx, WHITE);
        spr.fillCircle(mx, my, max(1, mrx - mth), BG); break;
      default:
        spr.fillRoundRect(mx - mrx, my - mry, 2 * mrx, 2 * mry, mR, WHITE); break;
    }
  }

  // blush
  if (blushA > 0.02f) {
    uint8_t rr = (uint8_t)(230 * blushA);
    uint8_t gg = (uint8_t)(70 * blushA);
    uint8_t bb = (uint8_t)(90 * blushA);
    uint16_t blushCol = spr.color565(rr, gg, bb);
    spr.fillEllipse(62, 152, 20, 11, blushCol);
    spr.fillEllipse(178, 152, 20, 11, blushCol);
  }

  // zzz / extras
  if (f.extra == 1) {
    int dz = 0, dx = 0;
    if (anim == 6) {
      dz = ((int)(t / 400.0f)) % 3 * 4 + (int)(sinf(t / 900.0f) * 2);
      dx = (int)(sinf(t / 1200.0f) * 3);
    }
    spr.setTextColor(0x8410);
    spr.setTextSize(3);
    spr.setTextDatum(top_left);
    spr.drawString("z", 175 + dx, 40 - dz);
    spr.drawString("Z", 195 + dx, 20 - dz/2);
  }

  // tears for crying
  if (anim == 2) {
    int phase = (int)(t / 30.0f) % 40;
    uint16_t tearCol = spr.color565(90, 170, 255);
    for (int k = 0; k < 2; k++) {
      int xi = (k == 0) ? 78 : 162;
      int baseY = ey + f.eyeRy + 2;
      for (int d = 0; d < 3; d++) {
        int yy = baseY + phase + d * 14;
        if (yy < 234) {
          spr.fillCircle(xi - 6 + (d % 2) * 3, yy, 3, tearCol);
          spr.fillCircle(xi - 6 + (d % 2) * 3, yy - 10, 2, tearCol);
        }
      }
    }
  }

  // tickled: tim hong, giot nuoc mat cuoi, vet run khi bi choc gheo
  if (tickle) {
    if (!tickleShut) {
      float bob = sinf(t / 260.0f);
      if (ticklePeek) {
        drawHeart(188, 52 + (int)roundf(bob * 3.0f), 7, spr.color565(255, 150, 175));
      } else {
        drawHeart(52, 56 + (int)roundf(bob * 3.0f), 6, spr.color565(255, 150, 175));
        drawHeart(192, 68 + (int)roundf(-bob * 2.0f), 5, spr.color565(255, 170, 190));
      }
    }
    if (tickleShut) {
      float drop = fmodf((float)t, 800.0f) / 800.0f;
      uint16_t tc1 = spr.color565(120, 190, 255);
      uint16_t tc2 = spr.color565(170, 220, 255);
      int xi[2] = {60, 180};
      for (int k = 0; k < 2; k++) {
        int yy = ey + f.eyeRy + 10 + (int)(drop * 26.0f);
        if (yy < 232) {
          spr.fillCircle(xi[k], yy, 3, tc1);
          spr.fillCircle(xi[k], yy - 8, 2, tc2);
        }
      }
    }
    if (!ticklePeek) {
      uint16_t dc = spr.color565(190, 190, 190);
      for (int sg = -1; sg <= 1; sg += 2) {
        int rr = 78 + (int)roundf(fabsf(sinf(t / 140.0f)) * 3.0f);
        int x1 = 120 + sg * rr;
        int y1 = 120 + (int)roundf(sinf(t / 100.0f) * 2.0f);
        spr.fillCircle(x1, y1, 2, dc);
      }
    }
  }

  // Vong sang theo am luong khi dang nghe
  if (state == ST_LISTEN) {
    int th = constrain(micLevel / 60, 1, 8);
    for (int k = 0; k < th; k++) spr.drawCircle(120, 120, 119 - k, CYAN);
  }

  // Cham cam = chua ket noi server
  if (!wsOk) spr.fillCircle(120, 14, 5, 0xFD20);

  spr.pushSprite(0, 0);
}

void showMsg(const char* m) {
  tft.fillScreen(TFT_BLACK);
  tft.setTextColor(TFT_WHITE);
  tft.setTextSize(2);
  tft.setTextDatum(middle_center);
  tft.drawString(m, 120, 120);
}

// ============================================================
//  setup / loop
// ============================================================
void setup() {
  Serial.begin(115200);
  pinMode(TOUCH_PIN, INPUT);
  tft.init();
  tft.setRotation(2);     // man hinh bi lat nguoc khi lap rap -> xoay 180 do
  tft.fillScreen(TFT_BLACK);
  spr.setColorDepth(16);
  if (psramFound()) spr.setPsram(true);
  if (!spr.createSprite(240, 240)) Serial.println("Khong tao duoc sprite!");

  showMsg("WiFi...");
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  uint32_t t0 = millis();
  while (WiFi.status() != WL_CONNECTED) {
    delay(300);
    if (millis() - t0 > 20000) {
      showMsg("Loi WiFi!");
      WiFi.disconnect();
      WiFi.begin(WIFI_SSID, WIFI_PASS);
      t0 = millis();
    }
  }
  WiFi.setSleep(false);   // giảm trễ
  Serial.println(WiFi.localIP());
  showMsg(WiFi.localIP().toString().c_str());
  delay(1000);

  initMic();
  initSpeaker();

  // Buffer âm thanh nhận về (đặt trong PSRAM nếu có)
  size_t sbSize = psramFound() ? 256 * 1024 : 48 * 1024;
  uint8_t* mem = (uint8_t*)heap_caps_malloc(sbSize + 1, psramFound() ? MALLOC_CAP_SPIRAM : MALLOC_CAP_8BIT);
  sb = xStreamBufferCreateStatic(sbSize, 1, mem, &sbStruct);
  xTaskCreatePinnedToCore(playerTask, "player", 4096, NULL, 3, NULL, 1);

  ws.begin(SERVER_IP, SERVER_PORT, "/");
  ws.onEvent(onWs);
  ws.setReconnectInterval(3000);
  ws.enableHeartbeat(15000, 3000, 2);

  lastAct = millis();
}

void loop() {
  static bool prevTouch = false;
  static uint32_t touchDownAt = 0;
  static bool isHoldRec = false;

  static int tapCount = 0;
  static uint32_t lastTapTime = 0;
  static uint32_t tempEmoUntil = 0;
  static uint32_t lastFrame = 0;

  ws.loop();
  uint32_t now = millis();
  bool touched = (digitalRead(TOUCH_PIN) == HIGH);
  // --- 1. BẮT ĐẦU CHẠM TAY VÀO CẢM BIẾN ---
  if (touched && !prevTouch && state == ST_IDLE && wsOk) {
    touchDownAt = now;
    isHoldRec = false;
  }
  
  // --- 2. ĐANG GIỮ TAY > 350ms -> CHUYỂN SANG GHI ÂM GIỌNG NÓI ---
  if (touched && !isHoldRec && state == ST_IDLE && wsOk) {
    if (now - touchDownAt >= HOLD_MS) {
      isHoldRec = true;
      tapCount = 0;          // Hủy đếm chạm trêu vì người dùng đang muốn nói
      tempEmoUntil = 0;
      startRecording();
    }
  }

  // --- 3. NHẢ TAY RA KHỎI CẢM BIẾN ---
  if (!touched && prevTouch) {
    if (state == ST_LISTEN) {
      // Đang ghi âm mà nhả tay -> kết thúc ghi âm & gửi lên Server
      stopRecording();
      isHoldRec = false;
    } else if (!isHoldRec && state == ST_IDLE && wsOk && (now - touchDownAt < HOLD_MS)) {
      // Chạm nhả nhanh (< 350ms) -> tính là 1 lần chạm trêu chọc
      if (now - lastTapTime > 3000) tapCount = 0; // Quá 3 giây không chạm tiếp thì reset
      tapCount++;
      lastTapTime = now;
      lastAct = now;

      if (tapCount == 1 || tapCount == 2) {
        emo = (tapCount == 1) ? E_CURIOUS : E_SURPRISED;
        tempEmoUntil = now + 1200;
      } else if (tapCount == 3 || tapCount == 4) {
        emo = E_SHY;
        tempEmoUntil = now + 1500;
      } else if (tapCount >= 5) {
        tapCount = 0;
        tempEmoUntil = 0;
        emo = E_TICKLED;
        state = ST_THINK;
        stateSince = now;
        ws.sendTXT("TOUCH_5");
      }
    }
  }
  prevTouch = touched;
  // --- 4. ĐANG THU ÂM ---
  if (state == ST_LISTEN) {
    recordPump();
    if (now - stateSince > MAX_REC_MS) {
      stopRecording();
      isHoldRec = false;
    }
  }

  // Tự trả mặt về bình thường nếu chạm dở chừng (1-4 lần) rồi dừng
  if (state == ST_IDLE && tempEmoUntil > 0 && now > tempEmoUntil) {
    tempEmoUntil = 0;
    emo = E_NEUTRAL;
  }

  if (speakDone) {
    speakDone = false;
    state = ST_IDLE;
    lastAct = now;
  }

  // Chống treo
  if (!wsOk && (state == ST_THINK || state == ST_SPEAK)) { state = ST_IDLE; lastAct = now; }
  if (state == ST_THINK && now - stateSince > 25000) { state = ST_IDLE; lastAct = now; }
  if (state == ST_SPEAK && now - stateSince > 60000) { state = ST_IDLE; lastAct = now; }

  if (now - lastFrame >= 33) {
    lastFrame = now;
    drawFace();
  }
}
