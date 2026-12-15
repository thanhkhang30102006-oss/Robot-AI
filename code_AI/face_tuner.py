#!/usr/bin/env python3
# face_tuner.py
# Trinh tinh chinh khuon mat robot - preview dung nhu firmware robot_ai.ino
# Man hinh that: GC9A01 240x240 TRON (duong kinh 240).
#
# Chay:  python3 face_tuner.py
# Test:  python3 face_tuner.py --sheet      (xuat face_sheet.png)
#
# Moi tham so tuong ung 1 field trong struct FaceP (xem nut "Xuat .h").

import base64
import io
import json
import math
import os
import sys
import copy
import tkinter as tk
from tkinter import ttk, messagebox

from PIL import Image, ImageDraw, ImageFont

try:                       # python3-pil.imagetk co the chua cai
    from PIL import ImageTk
except ImportError:
    ImageTk = None


def to_photo(img):
    """PIL Image -> tk.PhotoImage (khong can ImageTk)."""
    if ImageTk is not None:
        return ImageTk.PhotoImage(img)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return tk.PhotoImage(data=base64.b64encode(buf.getvalue()))

# ---------------------------------------------------------------- hang so
W = 240          # kich thuoc man hinh
SS = 3           # supersample de ve muot

BG      = (0, 0, 0)
WHITE   = (255, 255, 255)
CYAN    = (0, 255, 255)
PINK    = (230, 70, 90)
ZCOL    = (132, 129, 132)      # 0x8410
DOT     = (255, 166, 0)        # 0xFD20
BEZEL   = (16, 16, 18)
BLUSH   = (255, 110, 135)

EMOTIONS = [
    "neutral", "happy", "excited", "joyful", "love", "proud", "relaxed", "grateful",
    "playful", "sad", "angry", "furious", "disappointed", "frustrated", "lonely",
    "guilty", "shy", "curious", "confused", "surprised", "thinking", "focused",
    "suspicious", "bored", "sleepy", "sleeping", "tired", "sick", "dizzy",
    "wink", "winking", "crying", "tickled",
]

# eyeStyle
E_ELLIPSE, E_ARC, E_CLOSED, E_RECT, E_ARC_D = 0, 1, 2, 3, 4
# mouthStyle
M_SMILE, M_SAD, M_RING, M_WAVY, M_FLAT, M_SPEAK, M_LISTEN = 0, 1, 2, 3, 4, 5, 6
# lid
L_NONE, L_INNER, L_OUTER = 0, 1, 2

EYE_STYLES = ["0 - ellipse (mat tron)", "1 - arc ^ (vui)", "2 - thanh ngang (nham)",
              "3 - chu nhat rong (neutral)", "4 - arc u (nham vui)"]
MOUTH_STYLES = ["0 - cung cuoi", "1 - cung meu", "2 - vong tron rong", "3 - luon song",
                "4 - thanh ngang", "5 - mo tron hong (noi)", "6 - cham tron (nghe)"]
LIDS = ["0 - khong mi", "1 - mi trong (gian)", "2 - mi ngoai (buon)"]
EXTRAS = ["0 - khong", "1 - chu z z (buon ngu)"]
COLORS = ["0 - trang", "1 - cyan (dang nghe)"]
STATES = ["IDLE", "LISTEN", "THINK", "SPEAK"]

BASE = dict(
    eyeStyle=E_ELLIPSE, eyeStyleR=-1, eyeRx=26, eyeRy=32, pupil=11,
    gazeX=5, gazeY=3, eyeDy=0,
    lid=L_NONE, lidDepth=34,
    mouthStyle=M_FLAT, mouthX=120, mouthY=177, mouthRx=20, mouthRy=2,
    mouthTh=2, mouthR=2,
    blush=0.0, extra=0, color=0,
)


INT_KEYS = ("eyeStyle", "eyeStyleR", "eyeRx", "eyeRy", "pupil", "gazeX", "gazeY", "eyeDy",
            "lid", "lidDepth", "mouthStyle", "mouthX", "mouthY", "mouthRx",
            "mouthRy", "mouthTh", "mouthR", "extra", "color")


def normalize(p):
    """Ep kieu so cho dung (JSON cu co the lam float)."""
    for k in INT_KEYS:
        try:
            p[k] = int(round(float(p[k])))
        except (KeyError, TypeError, ValueError):
            pass
    try:
        p["blush"] = round(float(p["blush"]), 2)
    except (KeyError, TypeError, ValueError):
        pass
    return p


def mk(**kw):
    p = dict(BASE)
    p.update(kw)
    return p


# ---------------------------------------------------------------- preset
# ORIGINAL: y nguyen firmware hien tai (robot_ai.ino / drawFace)
ORIGINAL = {
    "neutral": mk(eyeStyle=E_RECT, eyeRx=33, eyeRy=20, pupil=0, gazeX=5, gazeY=4,
                  mouthStyle=M_FLAT, mouthX=120, mouthY=177, mouthRx=20, mouthRy=2, mouthR=2),
}
for _e in ["happy", "excited", "joyful", "love", "proud", "relaxed", "grateful",
           "playful", "wink", "winking"]:
    ORIGINAL[_e] = mk(eyeStyle=E_ARC, eyeDy=14,
                      mouthStyle=M_SMILE, mouthX=120, mouthY=165,
                      mouthRx=38, mouthRy=24, mouthTh=7)
for _e in ["sad", "disappointed", "frustrated", "lonely", "guilty", "crying"]:
    ORIGINAL[_e] = mk(lid=L_OUTER, mouthStyle=M_SAD, mouthY=185,
                      mouthRx=28, mouthRy=18, mouthTh=6)
for _e in ["angry", "furious"]:
    ORIGINAL[_e] = mk(lid=L_INNER, mouthStyle=M_SAD, mouthY=185,
                      mouthRx=30, mouthRy=14, mouthTh=6)
for _e in ["sleepy", "sleeping", "tired", "sick", "dizzy", "bored"]:
    ORIGINAL[_e] = mk(eyeStyle=E_CLOSED, eyeDy=7, mouthStyle=M_WAVY,
                      mouthX=120, mouthY=176, mouthRx=8, mouthRy=4)
ORIGINAL["sleepy"]["extra"] = 1
ORIGINAL["surprised"] = mk(eyeRx=30, eyeRy=38, pupil=7, gazeX=0, gazeY=0,
                           mouthStyle=M_RING, mouthX=120, mouthY=178,
                           mouthRx=14, mouthRy=18, mouthTh=6)
ORIGINAL["curious"] = mk(mouthStyle=M_RING, mouthX=120, mouthY=178,
                         mouthRx=14, mouthRy=18, mouthTh=6)
for _e in ["confused", "thinking", "suspicious"]:
    ORIGINAL[_e] = mk(mouthStyle=M_FLAT, mouthX=120, mouthY=177,
                      mouthRx=20, mouthRy=2, mouthR=2)
for _e in ["focused", "shy"]:
    ORIGINAL[_e] = mk(mouthStyle=M_FLAT, mouthX=120, mouthY=177,
                      mouthRx=20, mouthRy=2, mouthR=2)


# TUNED: bo tham so da tinh chinh (mac dinh cua tool)
#   - mat: 2 ben co the khac nhau (eyeStyleR) -> wink / winking
#   - huong nhin + do mo + mi mat + kich thuoc mieng tao khac biet
TUNED = {"neutral": dict(ORIGINAL["neutral"])}
TUNED.update({
    # --- tich cuc ---
    "happy":     mk(eyeStyle=E_ARC, eyeDy=14, mouthStyle=M_SMILE,
                    mouthX=120, mouthY=166, mouthRx=34, mouthRy=20, mouthTh=7, blush=0.15),
    "excited":   mk(eyeStyle=E_ARC, eyeDy=14, gazeY=-4,
                    mouthStyle=M_RING, mouthX=120, mouthY=174,
                    mouthRx=18, mouthRy=13, mouthTh=6, blush=0.30),
    "joyful":    mk(eyeStyle=E_ARC, eyeDy=14, gazeY=-2, mouthStyle=M_SMILE,
                    mouthX=120, mouthY=163, mouthRx=42, mouthRy=27, mouthTh=7, blush=0.35),
    "love":      mk(eyeRx=24, eyeRy=28, pupil=13, gazeX=0, gazeY=1,
                    mouthStyle=M_SMILE, mouthX=120, mouthY=172,
                    mouthRx=24, mouthRy=13, mouthTh=6, blush=0.60),
    "proud":     mk(eyeRx=24, eyeRy=24, pupil=9, gazeX=0, gazeY=-5,
                    lid=L_INNER, lidDepth=10, mouthStyle=M_SMILE,
                    mouthX=120, mouthY=168, mouthRx=30, mouthRy=16, mouthTh=6),
    "relaxed":   mk(eyeStyle=E_ARC_D, eyeDy=14, mouthStyle=M_SMILE,
                    mouthX=120, mouthY=172, mouthRx=24, mouthRy=11, mouthTh=5),
    "grateful":  mk(eyeStyle=E_ARC_D, eyeDy=14, mouthStyle=M_SMILE,
                    mouthX=120, mouthY=171, mouthRx=24, mouthRy=12, mouthTh=5, blush=0.30),
    "playful":   mk(eyeRx=25, eyeRy=30, pupil=10, gazeX=6, gazeY=-2,
                    mouthStyle=M_SMILE, mouthX=120, mouthY=168,
                    mouthRx=32, mouthRy=18, mouthTh=7, blush=0.25),
    "wink":      mk(eyeStyle=E_ARC, eyeStyleR=E_ELLIPSE, eyeDy=14,
                    eyeRx=26, eyeRy=32, pupil=11, gazeX=3, gazeY=-2,
                    mouthStyle=M_SMILE, mouthX=120, mouthY=167,
                    mouthRx=30, mouthRy=17, mouthTh=7, blush=0.20),
    "winking":   mk(eyeStyle=E_ELLIPSE, eyeStyleR=E_ARC, eyeDy=14,
                    eyeRx=26, eyeRy=32, pupil=11, gazeX=-3, gazeY=-2,
                    mouthStyle=M_SMILE, mouthX=120, mouthY=167,
                    mouthRx=30, mouthRy=17, mouthTh=7, blush=0.20),
    # --- buon / tieu cuc ---
    "sad":       mk(eyeRx=24, eyeRy=30, pupil=10, gazeX=2, gazeY=6,
                    lid=L_OUTER, lidDepth=32, mouthStyle=M_SAD,
                    mouthX=120, mouthY=186, mouthRx=26, mouthRy=16, mouthTh=6),
    "disappointed": mk(eyeRx=23, eyeRy=27, pupil=10, gazeX=3, gazeY=7,
                       lid=L_OUTER, lidDepth=24, mouthStyle=M_SAD,
                       mouthX=120, mouthY=188, mouthRx=20, mouthRy=11, mouthTh=5),
    "lonely":    mk(eyeRx=21, eyeRy=25, pupil=9, gazeX=-4, gazeY=7,
                    lid=L_OUTER, lidDepth=18, mouthStyle=M_SAD,
                    mouthX=120, mouthY=189, mouthRx=16, mouthRy=8, mouthTh=4),
    "guilty":    mk(eyeRx=22, eyeRy=27, pupil=9, gazeX=-3, gazeY=8,
                    lid=L_OUTER, lidDepth=14, mouthStyle=M_SAD,
                    mouthX=120, mouthY=190, mouthRx=14, mouthRy=7, mouthTh=4, blush=0.15),
    "crying":    mk(eyeRx=24, eyeRy=16, pupil=9, gazeX=0, gazeY=7,
                    lid=L_OUTER, lidDepth=26, mouthStyle=M_SAD,
                    mouthX=120, mouthY=184, mouthRx=32, mouthRy=20, mouthTh=6),
    # --- gian ---
    "angry":     mk(eyeRx=24, eyeRy=24, pupil=9, gazeX=0, gazeY=2,
                    lid=L_INNER, lidDepth=40, mouthStyle=M_SAD,
                    mouthX=120, mouthY=186, mouthRx=26, mouthRy=12, mouthTh=6),
    "furious":   mk(eyeRx=28, eyeRy=27, pupil=9, gazeX=0, gazeY=1,
                    lid=L_INNER, lidDepth=50, mouthStyle=M_SAD,
                    mouthX=120, mouthY=188, mouthRx=34, mouthRy=16, mouthTh=6),
    "frustrated": mk(eyeRx=25, eyeRy=24, pupil=9, gazeX=7, gazeY=3,
                     lid=L_INNER, lidDepth=34, mouthStyle=M_SAD,
                     mouthX=120, mouthY=187, mouthRx=22, mouthRy=10, mouthTh=5),
    # --- ngai / to mo / nghi ngo ---
    "shy":       mk(eyeRx=23, eyeRy=29, pupil=10, gazeX=-2, gazeY=7,
                    lid=L_OUTER, lidDepth=8, mouthStyle=M_SMILE,
                    mouthX=120, mouthY=176, mouthRx=18, mouthRy=9, mouthTh=4, blush=0.70),
    "curious":   mk(eyeRx=28, eyeRy=34, pupil=8, gazeX=7, gazeY=-6,
                    mouthStyle=M_RING, mouthX=120, mouthY=177,
                    mouthRx=10, mouthRy=13, mouthTh=5),
    "confused":  mk(eyeRx=26, eyeRy=30, pupil=9, gazeX=8, gazeY=2,
                    mouthStyle=M_WAVY, mouthX=118, mouthY=177,
                    mouthRx=12, mouthRy=6),
    "surprised": mk(eyeRx=30, eyeRy=38, pupil=7, gazeX=0, gazeY=0,
                    mouthStyle=M_RING, mouthX=120, mouthY=178,
                    mouthRx=14, mouthRy=18, mouthTh=6),
    "thinking":  mk(eyeRx=24, eyeRy=28, pupil=10, gazeX=-9, gazeY=-9,
                    mouthStyle=M_FLAT, mouthX=116, mouthY=177,
                    mouthRx=11, mouthRy=2, mouthR=1),
    "focused":   mk(eyeRx=22, eyeRy=24, pupil=8, gazeX=0, gazeY=0,
                    lid=L_INNER, lidDepth=12, mouthStyle=M_FLAT,
                    mouthX=120, mouthY=177, mouthRx=16, mouthRy=2, mouthR=1),
    "suspicious": mk(eyeRx=26, eyeRy=19, pupil=8, gazeX=9, gazeY=0,
                     lid=L_INNER, lidDepth=22, mouthStyle=M_FLAT,
                     mouthX=112, mouthY=177, mouthRx=14, mouthRy=2, mouthR=1),
    # --- met / benh ---
    "bored":     mk(eyeRx=26, eyeRy=26, pupil=9, gazeX=0, gazeY=6,
                    lid=L_INNER, lidDepth=20, mouthStyle=M_FLAT,
                    mouthX=120, mouthY=178, mouthRx=12, mouthRy=2, mouthR=1),
    "sleepy":    mk(eyeStyle=E_CLOSED, eyeDy=7, gazeY=6, mouthStyle=M_WAVY,
                    mouthX=120, mouthY=176, mouthRx=8, mouthRy=4, extra=1),
    "sleeping":  mk(eyeStyle=E_ARC_D, eyeDy=14, mouthStyle=M_FLAT,
                    mouthX=120, mouthY=178, mouthRx=10, mouthRy=2, mouthR=1, extra=1),
    "tired":     mk(eyeStyle=E_CLOSED, eyeDy=7, gazeY=7, mouthStyle=M_SAD,
                    mouthX=120, mouthY=185, mouthRx=18, mouthRy=8, mouthTh=4),
    "sick":      mk(eyeRx=24, eyeRy=18, pupil=8, gazeY=7, lid=L_OUTER, lidDepth=16,
                    mouthStyle=M_SAD, mouthX=120, mouthY=183,
                    mouthRx=16, mouthRy=7, mouthTh=4),
    "dizzy":     mk(eyeRx=26, eyeRy=30, pupil=5, gazeX=0, gazeY=2,
                    mouthStyle=M_WAVY, mouthX=120, mouthY=176,
                    mouthRx=12, mouthRy=6),
    # --- bi choc gheo: ngai ngung, cuoi mim, thich thu ---
    "tickled":   mk(eyeStyle=E_ELLIPSE, eyeStyleR=E_ARC_D,
                    eyeRx=26, eyeRy=29, pupil=12, gazeX=-8, gazeY=5,
                    lid=L_OUTER, lidDepth=9,
                    mouthStyle=M_SMILE, mouthX=120, mouthY=174,
                    mouthRx=24, mouthRy=10, mouthTh=5, mouthR=2, blush=0.72),
})

DEFAULTS = TUNED
PRESETS = {"Moi (da tinh chinh)": TUNED, "Goc firmware": ORIGINAL}

# Loai animation khi bat "Dong" (animate=True). Emotion khong co trong map -> "default"
# (chop mat + nhin ngang/doc + mieng song neu co).
ANIM = {
    "dizzy":      "spin",     # dong tu quay tron
    "crying":     "tears",    # nuoc mat roi
    "excited":    "pulse",    # mat + mieng phong to/thu nho
    "surprised":  "pulse",
    "happy":      "blush",    # blush nhip
    "joyful":     "blush",
    "love":       "blush",
    "playful":    "blush",
    "angry":      "shake",    # mat rung
    "furious":    "shake",
    "frustrated": "shake",
    "sleepy":     "zzz",      # z z troi len
    "sleeping":   "zzz",
    "tickled":    "tickle",   # ngai nguong cuoi mim + thich thu khi bi choc gheo
}

SAVE_FILE = "face_params.json"
TICKLE_MS = 8000.0          # animation tickled dai 8 giay/lap


# ---------------------------------------------------------------- ve hinh
class Cv:
    """Wrapper ImageDraw, toa do logic 240x240 -> supersample SS."""

    def __init__(self):
        self.im = Image.new("RGB", (W * SS, W * SS), BG)
        self.d = ImageDraw.Draw(self.im)

    def ellipse(self, cx, cy, rx, ry, c):
        if rx <= 0 or ry <= 0:
            return
        self.d.ellipse([(cx - rx) * SS, (cy - ry) * SS,
                        (cx + rx) * SS, (cy + ry) * SS], fill=c)

    def circle(self, cx, cy, r, c):
        self.ellipse(cx, cy, r, r, c)

    def rect(self, x, y, w, h, c):
        if w <= 0 or h <= 0:
            return
        self.d.rectangle([x * SS, y * SS, (x + w) * SS - 1, (y + h) * SS - 1], fill=c)

    def rrect(self, x, y, w, h, r, c):
        if w <= 0 or h <= 0:
            return
        rr = max(0.0, min(r, w / 2.0, h / 2.0))
        self.d.rounded_rectangle([x * SS, y * SS, (x + w) * SS - 1, (y + h) * SS - 1],
                                 radius=rr * SS, fill=c)

    def tri(self, a, b, c_, col):
        self.d.polygon([(a[0] * SS, a[1] * SS), (b[0] * SS, b[1] * SS),
                        (c_[0] * SS, c_[1] * SS)], fill=col)

    def soft_ellipse(self, cx, cy, rx, ry, col, alpha):
        ov = Image.new("RGBA", self.im.size, (0, 0, 0, 0))
        ImageDraw.Draw(ov).ellipse(
            [(cx - rx) * SS, (cy - ry) * SS, (cx + rx) * SS, (cy + ry) * SS],
            fill=col + (int(255 * max(0.0, min(1.0, alpha))),))
        self.im = Image.alpha_composite(self.im.convert("RGBA"), ov).convert("RGB")
        self.d = ImageDraw.Draw(self.im)


def mouth_arc(cv, cx, cy, rx, ry, th, smile, col):
    """Port cua mouthArc() trong firmware."""
    cv.ellipse(cx, cy, rx, ry, col)
    cv.ellipse(cx, cy, rx - th, ry - th, BG)
    if smile:
        cv.rect(cx - rx - 1, cy - ry - 1, 2 * rx + 3, ry + 1, BG)
    else:
        cv.rect(cx - rx - 1, cy, 2 * rx + 3, ry + 2, BG)


def draw_heart(cv, cx, cy, s, col):
    """Trai tim nho (*chu mieng*) cho animation tickled."""
    cv.circle(cx - s * 0.42, cy - s * 0.22, s * 0.48, col)
    cv.circle(cx + s * 0.42, cy - s * 0.22, s * 0.48, col)
    cv.tri((cx - s * 0.88, cy - s * 0.02), (cx + s * 0.88, cy - s * 0.02),
           (cx, cy + s * 1.02), col)


def draw_eye(cv, cx, cy, rx, ry, col, pr, gx, gy):
    """Port cua drawEye() trong firmware."""
    if ry < 4:
        cv.rrect(cx - rx, cy - 2, 2 * rx, 4, 2, col)
        return
    cv.ellipse(cx, cy, rx, ry, col)
    if ry > 14 and pr > 0:
        cv.circle(cx + gx, cy + gy, pr, BG)
        cv.circle(cx + gx + 4, cy + gy - 4, 3, WHITE)


def blink_open(t):
    """Giong blinkOpen(): chop mat ~4s/lan, tat 160ms."""
    d = t % 4000
    if d < 160:
        f = 1.0 - d / 80.0 if d < 80 else (d - 80) / 80.0
        return max(0.08, f)
    return 1.0


def render_face(params, emo="neutral", state="IDLE", t=0.0, animate=False,
                openf=1.0, mic=3):
    """Ve 1 frame 240x240 giong drawFace() cua firmware."""
    p = params[emo]
    cv = Cv()
    neutral = params["neutral"]
    anim = ANIM.get(emo, "default")
    if state in ("LISTEN", "THINK") and emo != "neutral":
        anim = "default"
    tickle = animate and anim == "tickle"
    tickle_ph = ((t % TICKLE_MS) / TICKLE_MS) if tickle else 0.0
    tickle_peek = tickle and 0.30 <= tickle_ph < 0.52   # ngai nguong nhin di
    tickle_shut = tickle and 0.52 <= tickle_ph < 0.76   # nhim mat cuoi khuc khich

    shown = p
    if state in ("LISTEN", "THINK"):
        shown = neutral          # firmware: nghe/nghi -> mat neutral

    col = CYAN if state == "LISTEN" else WHITE
    openv = blink_open(t) if animate else max(0.0, min(1.0, openf))

    # gaze
    erx = shown["eyeRx"]; ery = shown["eyeRy"]
    if animate:
        if anim == "spin":
            gx = int(math.cos(t / 200.0) * max(1, erx - 6))
            gy = int(math.sin(t / 200.0) * max(1, ery - 6))
        elif anim == "shake":
            gx = int(math.sin(t / 80.0) * 4)
            gy = int(math.sin(t / 110.0) * 2)
        elif anim == "tickle":
            gx = int(math.sin(t / 95.0) * 2) - 7
            gy = 4 + int(math.sin(t / 120.0) * 1)
        else:
            gx = int(math.sin(t / 1700.0) * p["gazeX"])
            gy = int(math.sin(t / 2300.0) * p["gazeY"])
        ph = int(t // 1500) % 4
        rx_off = p["gazeX"] * (1 if ph in (1, 3) else -1)
        ry_off = p["gazeY"] * (1 if ph in (1, 2) else -1)
        # pulse: mat phong to / thu nho
        if anim == "pulse":
            sc = 1.0 + 0.08 * math.sin(t / 400.0)
            erx = max(4, int(shown["eyeRx"] * sc))
            ery = max(4, int(shown["eyeRy"] * sc))
    else:
        gx, gy = p["gazeX"], p["gazeY"]
        rx_off = p["gazeX"] if p["gazeX"] >= 0 else -abs(p["gazeX"])
        ry_off = p["gazeY"] if p["gazeY"] >= 0 else -abs(p["gazeY"])

    ex = [78, 162]
    ey = 100

    for i, cx in enumerate(ex):
        left = (i == 0)
        st = shown["eyeStyle"]
        if i == 1 and shown.get("eyeStyleR", -1) >= 0:
            st = shown["eyeStyleR"]
        ec = col if shown["color"] == 0 else CYAN
        edy = shown["eyeDy"]
        if tickle:
            edy += int(round(math.sin(t / 80.0 + i * 0.8) * 2))
            if tickle_shut:
                st = E_ARC_D

        if st == E_ARC:
            if tickle:
                k = abs(math.sin(t / 110.0 + i * 0.5))
                boost = 1.6 if tickle_shut else 1.0
                arx = 23 + int(round(k * 2 * boost))
                ary = 18 + int(round(k * 2 * boost))
                ath = 8 + int(round(k * boost))
            elif animate and anim == "pulse":
                arx = 24 + int(round(3 * math.sin(t / 400.0)))
                ary = 20 + int(round(3 * math.sin(t / 400.0)))
                ath = 8 + int(round(2 * math.sin(t / 400.0)))
            else:
                arx, ary, ath = 24, 20, 8
            mouth_arc(cv, cx, ey + edy, arx, ary, ath, False, ec)
        elif st == E_ARC_D:
            if tickle:
                k = abs(math.sin(t / 110.0 + i * 0.5))
                boost = 1.6 if tickle_shut else 1.0
                mouth_arc(cv, cx, ey + edy, 23 + int(round(k * 2 * boost)),
                          18 + int(round(k * 2 * boost)),
                          8 + int(round(k * boost)), True, ec)
            else:
                mouth_arc(cv, cx, ey + edy, 24, 20, 8, True, ec)
        elif st == E_CLOSED:
            cv.rrect(cx - 24, ey + shown["eyeDy"] - 3, 48, 6, 3, ec)
        elif st == E_RECT:
            w = shown["eyeRx"] * 2
            h0 = shown["eyeRy"] * 2
            h = int(h0 * openv)
            if h < 4:
                h = 4
            th = 3
            r = 7
            if animate and anim == "spin":
                ox = int(math.cos(t / 250.0) * 6)
                oy = int(math.sin(t / 250.0) * 5)
            else:
                ox, oy = rx_off, ry_off
            if openv < 0.3:
                mouth_arc(cv, cx + ox, ey + oy, 23, 6, 3, False, ec)
            else:
                cv.rrect(cx + ox - w / 2, ey + oy - h / 2, w, h, r, ec)
                ri = max(1, r - th)
                cv.rrect(cx + ox - w / 2 + th, ey + oy - h / 2 + th,
                         w - 2 * th, h - 2 * th, ri, BG)
        else:
            pr = shown["pupil"]
            if animate and anim == "pulse":
                pr = max(3, pr + int(round(3 * math.sin(t / 400.0))))
            p_erx, p_ery, p_gx, p_gy = erx, ery, gx, gy
            if tickle:
                if tickle_peek:
                    p_erx = max(10, shown["eyeRx"])
                    p_ery = max(12, int(shown["eyeRy"] * 1.02))
                    p_gx, p_gy = -11, 7
                else:
                    # cuoi khuc khich: mat het lai, long den long lay
                    p_ery = max(8, int(shown["eyeRy"] * 0.66))
                    p_gx = shown["gazeX"] + int(round(math.sin(t / 95.0) * 2))
                    p_gy = shown["gazeY"]
                    pr = max(5, shown["pupil"] - 1)
            draw_eye(cv, cx, ey + edy, p_erx,
                     int(p_ery * openv), ec, pr, p_gx, p_gy)
            # mi mat
            lid = shown["lid"]
            if lid != L_NONE:
                top = ey + edy - shown["eyeRy"] - 2
                d = shown["lidDepth"]
                if tickle:
                    d = max(3, d + (-4 if tickle_peek else 2))
                rx = shown["eyeRx"]
                if lid == L_INNER:
                    if left:
                        cv.tri((cx - rx - 3, top), (cx + rx + 3, top),
                               (cx + rx + 3, top + d), BG)
                    else:
                        cv.tri((cx - rx - 3, top), (cx + rx + 3, top),
                               (cx - rx - 3, top + d), BG)
                else:
                    if left:
                        cv.tri((cx - rx - 3, top), (cx + rx + 3, top),
                               (cx - rx - 3, top + d), BG)
                    else:
                        cv.tri((cx - rx - 3, top), (cx + rx + 3, top),
                               (cx + rx + 3, top + d), BG)

    # ------------------------------------------------------------ mieng
    if state == "SPEAK":
        ry = 6 + abs(math.sin(t / 110.0)) * 16
        cv.ellipse(120, 175, 24, ry, PINK)
    elif state == "THINK":
        a = int(t // 300) % 3
        for k in range(3):
            cv.circle(100 + 20 * k, 182, 7 if k == a else 4, WHITE)
    elif state == "LISTEN":
        cv.circle(120, 178, 8, WHITE)
        cv.circle(120, 178, 4, BG)
    else:
        m = shown
        ms = m["mouthStyle"]
        mx, my = m["mouthX"], m["mouthY"]
        mrx, mry, mth = m["mouthRx"], m["mouthRy"], m["mouthTh"]
        if ms == M_SMILE:
            if tickle:
                if tickle_peek:
                    # cuoi mim ngai nguong
                    mrx = max(10, mrx - 3)
                    mry = max(7, mry - 2)
                    my += 1
                elif tickle_shut:
                    # cuoi khuc khich
                    mrx += 3 + int(round(math.sin(t / 120.0) * 2))
                    mry += 2 + int(round(abs(math.sin(t / 130.0)) * 2))
                    my += int(round(math.sin(t / 110.0)))
                else:
                    # thich thu, mieng nhun nhe
                    mrx += int(round(math.sin(t / 130.0) * 1.5))
                    mry += int(round(abs(math.sin(t / 150.0)) * 1.5))
                    my += int(round(math.sin(t / 105.0)))
            mouth_arc(cv, mx, my, mrx, mry, mth, True, WHITE)
        elif ms == M_SAD:
            mouth_arc(cv, mx, my, mrx, mry, mth, False, WHITE)
        elif ms == M_RING:
            if animate and anim == "pulse":
                mrx = mrx + int(round(3 * math.sin(t / 400.0)))
                mry = mry + int(round(2 * math.sin(t / 400.0)))
                mth = mth + int(round(2 * math.sin(t / 400.0)))
            cv.ellipse(mx, my, max(2, mrx), max(2, mry), WHITE)
            cv.ellipse(mx, my, max(1, mrx - mth), max(1, mry - mth), BG)
        elif ms == M_WAVY:
            ry = mry + int(math.sin(t / 600.0) * 2) if animate else mry
            cv.ellipse(mx, my, mrx, max(1, ry), WHITE)
        elif ms == M_FLAT:
            cv.rrect(mx - mrx, my - mry, 2 * mrx, 2 * mry, m["mouthR"], WHITE)
        elif ms == M_SPEAK:
            cv.ellipse(mx, my, mrx, mry, PINK)
        elif ms == M_LISTEN:
            cv.circle(mx, my, mrx, WHITE)
            cv.circle(mx, my, max(1, mrx - mth), BG)

    # ------------------------------------------------------------ phu
    blush_a = shown["blush"]
    if tickle:
        if tickle_peek:
            factor = 1.0
        elif tickle_shut:
            factor = 0.90 + 0.10 * math.sin(t / 170.0)
        else:
            factor = 0.75 + 0.25 * math.sin(t / 210.0)
        blush_a = min(1.0, shown["blush"] * factor)
    elif animate and anim == "blush":
        blush_a = shown["blush"] * (0.65 + 0.35 * math.sin(t / 600.0))
    if blush_a > 0.02:
        cv.soft_ellipse(62, 152, 20, 11, BLUSH, blush_a)
        cv.soft_ellipse(178, 152, 20, 11, BLUSH, blush_a)

    if shown["extra"] == 1:
        try:
            fnt = ImageFont.load_default(size=int(24 * SS))
        except Exception:
            fnt = ImageFont.load_default()
        if animate:
            dz = int(((t / 400.0) % 3) * 4) + int(math.sin(t / 900.0) * 2)
            dx = int(math.sin(t / 1200.0) * 3)
        else:
            dz = 0; dx = 0
        cv.d.text(((175 + dx) * SS, (40 - dz) * SS), "z", font=fnt, fill=ZCOL)
        cv.d.text(((195 + dx) * SS, (20 - dz // 2) * SS), "Z", font=fnt, fill=ZCOL)

    if state == "LISTEN":
        th = max(1, min(8, mic))
        for k in range(th):
            cv.d.ellipse([(120 - (119 - k)) * SS, (120 - (119 - k)) * SS,
                          (120 + (119 - k)) * SS, (120 + (119 - k)) * SS],
                         outline=CYAN, width=SS)


    # ------------------------------------------------------------ nuoc mat (crying)
    if animate and anim == "tears":
        phase = (t / 30.0) % 40.0
        for xi in (78, 162):
            base_y = ey + shown["eyeRy"] + 2
            for k in range(3):
                yy = base_y + int(phase) + k * 14
                if yy < W - 6:
                    cv.circle(xi - 6 + (k % 2) * 3, yy, 3, (90, 170, 255))
                    cv.circle(xi - 6 + (k % 2) * 3, yy - 10, 2, (120, 190, 255))

    # ------------------------------------------------------------ tickled (ngai nguong, bi choc gheo)
    if tickle:
        # tim hong nho bay len khi thich thu duoc choc gheo
        if not tickle_shut:
            bob = math.sin(t / 260.0)
            if tickle_peek:
                draw_heart(cv, 188, 52 + int(round(bob * 3)), 7, (255, 150, 175))
            else:
                draw_heart(cv, 52, 56 + int(round(bob * 3)), 6, (255, 150, 175))
                draw_heart(cv, 192, 68 + int(round(-bob * 2)), 5, (255, 170, 190))
        # giot nuoc mat cuoi khi nhim mat cuoi khuc khich
        if tickle_shut:
            drop = ((t % 800.0) / 800.0)
            for xi in (60, 180):
                yy = ey + shown["eyeRy"] + 10 + int(drop * 26)
                if yy < W - 8:
                    cv.circle(xi, yy, 3, (120, 190, 255))
                    cv.circle(xi, yy - 8, 2, (170, 220, 255))
        # vet run nhe hai ben khi bi choc gheo
        if not tickle_peek:
            for sgn in (-1, 1):
                rr = 78 + int(round(abs(math.sin(t / 140.0)) * 3))
                x1 = 120 + sgn * rr
                y1 = 120 + int(round(math.sin(t / 100.0) * 2))
                cv.circle(x1, y1, 2, (190, 190, 190))

    return cv.im.resize((W, W), Image.LANCZOS)


def screen_image(img, scale=2):
    """Boc frame 240x240 bang vien man hinh TRON -> anh hien thi."""
    mask = Image.new("L", (W * SS, W * SS), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, W * SS - 1, W * SS - 1], fill=255)
    mask = mask.resize((W, W), Image.LANCZOS)
    out = Image.new("RGB", (W, W), BEZEL)
    out.paste(img, (0, 0), mask)
    return out.resize((W * scale, W * scale), Image.LANCZOS)


# ---------------------------------------------------------------- C++ export
def cpp_entry(name, p):
    return ("  { %d, %d, %d, %d, %d, %d, %d, %d, %d, %d,  "
            "%d, %d, %d, %d, %d, %d, %d, %.2ff, %d, %d }, // %s" % (
                p["eyeStyle"], p["eyeStyleR"], p["eyeRx"], p["eyeRy"], p["pupil"], p["gazeX"],
                p["gazeY"], p["eyeDy"], p["lid"], p["lidDepth"],
                p["mouthStyle"], p["mouthX"], p["mouthY"], p["mouthRx"],
                p["mouthRy"], p["mouthTh"], p["mouthR"], p["blush"],
                p["extra"], p["color"], name))


HEADER = """// face_params.h - sinh tu face_tuner.py (dung sua tay file nay)
#pragma once
#include <stdint.h>

struct FaceP {
  uint8_t  eyeStyle;   // 0 ellipse, 1 arc ^, 2 thanh ngang, 3 chu nhat rong, 4 arc u
  int8_t   eyeStyleR;  // mat phai: -1 = giong mat trai
  int16_t  eyeRx, eyeRy, pupil;
  int16_t  gazeX, gazeY;   // bien do nhin ngang/doc
  int16_t  eyeDy;          // lech tam mat theo Y
  int8_t   lid;            // 0 khong, 1 mi trong, 2 mi ngoai
  int16_t  lidDepth;
  uint8_t  mouthStyle;     // 0 cuoi,1 meu,2 vong,3 luon song,4 thanh,5 mo,6 cham
  int16_t  mouthX, mouthY, mouthRx, mouthRy, mouthTh, mouthR;
  float    blush;
  uint8_t  extra;          // 0 khong, 1 z z
  uint8_t  color;          // 0 trang, 1 cyan
};

// thu tu khop enum Emo trong robot_ai.ino
static const FaceP FACE[E_COUNT] = {
"""


def export_header(params, path):
    lines = [HEADER]
    for e in EMOTIONS:
        lines.append(cpp_entry(e, params[e]))
    lines.append("};\n")
    txt = "\n".join(lines)
    with open(path, "w") as f:
        f.write(txt)
    return txt


# ---------------------------------------------------------------- GUI
class Tuner:
    def __init__(self, root):
        self.root = root
        root.title("Face Tuner - man hinh tron 240x240")
        self.params = {e: copy.deepcopy(DEFAULTS[e]) for e in EMOTIONS}
        self.cur = "neutral"
        self.state = "IDLE"
        self.animate = tk.BooleanVar(value=False)
        self.openv = tk.DoubleVar(value=1.0)
        self.t = 0.0
        self.scale = 2
        self._photo = None
        self._job = None
        self._loading = False

        self.load_json(silent=True)
        self.build_ui()
        self.refresh_all()
        self.tick()

    # ------------------------------------------------------------ UI
    def build_ui(self):
        root = self.root
        left = tk.Frame(root)
        left.pack(side=tk.LEFT, fill=tk.Y, padx=10, pady=10)

        self.canvas = tk.Canvas(left, width=W * self.scale, height=W * self.scale,
                                bg="#101012", highlightthickness=1,
                                highlightbackground="#333")
        self.canvas.pack()

        info = tk.Frame(left)
        info.pack(fill=tk.X, pady=(8, 0))
        self.lbl_emo = tk.Label(info, text="neutral", font=("DejaVu Sans", 13, "bold"))
        self.lbl_emo.pack(anchor="w")
        self.lbl_anim = tk.Label(info, text="", fg="#888", font=("DejaVu Sans", 9))
        self.lbl_anim.pack(anchor="w")

        row = tk.Frame(info)
        row.pack(fill=tk.X, pady=4)
        tk.Label(row, text="Emotion:").pack(side=tk.LEFT)
        self.cb_emo = ttk.Combobox(row, values=EMOTIONS, state="readonly", width=14)
        self.cb_emo.set(self.cur)
        self.cb_emo.pack(side=tk.LEFT, padx=4)
        self.cb_emo.bind("<<ComboboxSelected>>", self.on_emo)

        row2 = tk.Frame(info)
        row2.pack(fill=tk.X, pady=2)
        tk.Label(row2, text="State:").pack(side=tk.LEFT)
        self.cb_state = ttk.Combobox(row2, values=STATES, state="readonly", width=8)
        self.cb_state.set("IDLE")
        self.cb_state.pack(side=tk.LEFT, padx=4)
        self.cb_state.bind("<<ComboboxSelected>>", self.on_state)

        ttk.Checkbutton(row2, text="Dong", variable=self.animate,
                        command=self.on_anim).pack(side=tk.LEFT, padx=8)

        rowp = tk.Frame(info)
        rowp.pack(fill=tk.X, pady=2)
        tk.Label(rowp, text="Preset:").pack(side=tk.LEFT)
        self.cb_preset = ttk.Combobox(rowp, values=list(PRESETS), state="readonly", width=18)
        self.cb_preset.set(list(PRESETS)[0])
        self.cb_preset.pack(side=tk.LEFT, padx=4)
        self.cb_preset.bind("<<ComboboxSelected>>", self.on_preset)

        row3 = tk.Frame(info)
        row3.pack(fill=tk.X, pady=2)
        tk.Label(row3, text="Mo mat:").pack(side=tk.LEFT)
        ttk.Scale(row3, from_=0.0, to=1.0, variable=self.openv,
                  command=lambda v: self.draw()).pack(side=tk.LEFT, fill=tk.X, expand=True)

        btns = tk.Frame(info)
        btns.pack(fill=tk.X, pady=(8, 0))
        tk.Button(btns, text="Luu JSON", command=self.save_json).pack(side=tk.LEFT, padx=2)
        tk.Button(btns, text="Reset", command=self.reset).pack(side=tk.LEFT, padx=2)
        tk.Button(btns, text="Xem %d" % len(EMOTIONS), command=self.show_sheet).pack(side=tk.LEFT, padx=2)

        btns2 = tk.Frame(info)
        btns2.pack(fill=tk.X, pady=4)
        tk.Button(btns2, text="Copy C++", command=self.copy_cpp).pack(side=tk.LEFT, padx=2)
        tk.Button(btns2, text="Xuat .h", command=self.export_h).pack(side=tk.LEFT, padx=2)

        # ---------------------------------------------------- panel phai
        right = tk.Frame(root)
        right.pack(side=tk.LEFT, fill=tk.BOTH, expand=True, padx=(0, 10), pady=10)

        colA = tk.Frame(right)
        colA.pack(side=tk.LEFT, fill=tk.Y, padx=4)
        colB = tk.Frame(right)
        colB.pack(side=tk.LEFT, fill=tk.Y, padx=4)

        g_eye = tk.LabelFrame(colA, text="Mat", padx=6, pady=4)
        g_eye.pack(fill=tk.X, pady=(0, 6))
        self.cb_eye = self.add_combo(g_eye, "eyeStyle", EYE_STYLES)
        self.cb_eyeR = self.add_combo(g_eye, "eyeStyleR",
                                      ["-1 - giong mat trai"] + EYE_STYLES, offset=-1)

        self.sliders = {}
        for k, lo, hi, res in [
            ("eyeRx", 4, 45, 1), ("eyeRy", 2, 45, 1), ("pupil", 0, 20, 1),
            ("gazeX", -12, 12, 1), ("gazeY", -12, 12, 1), ("eyeDy", -20, 30, 1),
        ]:
            self.add_slider(g_eye, k, lo, hi, res)

        g_lid = tk.LabelFrame(colA, text="Mi mat", padx=6, pady=4)
        g_lid.pack(fill=tk.X, pady=(0, 6))
        self.cb_lid = self.add_combo(g_lid, "lid", LIDS)
        self.add_slider(g_lid, "lidDepth", 0, 60, 1)

        g_mouth = tk.LabelFrame(colB, text="Mieng", padx=6, pady=4)
        g_mouth.pack(fill=tk.X, pady=(0, 6))
        self.cb_mouth = self.add_combo(g_mouth, "mouthStyle", MOUTH_STYLES)
        for k, lo, hi, res in [
            ("mouthX", 40, 200, 1), ("mouthY", 130, 210, 1),
            ("mouthRx", 2, 60, 1), ("mouthRy", 1, 40, 1),
            ("mouthTh", 1, 20, 1), ("mouthR", 0, 12, 1),
        ]:
            self.add_slider(g_mouth, k, lo, hi, res)

        g_misc = tk.LabelFrame(colB, text="Khac", padx=6, pady=4)
        g_misc.pack(fill=tk.X, pady=(0, 6))
        self.add_slider(g_misc, "blush", 0.0, 1.0, 0.01)
        self.cb_extra = self.add_combo(g_misc, "extra", EXTRAS)
        self.cb_color = self.add_combo(g_misc, "color", COLORS)

        hint = tk.Label(colB, text="Moi dong tuong ung 1 field FaceP.\n"
                                   "Bam 'Copy C++' de lay dong cua emotion\n"
                                   "dang chon, hoac 'Xuat .h' de lay ca bang.",
                        justify=tk.LEFT, fg="#666")
        hint.pack(anchor="w", pady=(8, 0))

    def add_combo(self, parent, key, values, offset=0):
        f = tk.Frame(parent)
        f.pack(fill=tk.X, pady=2)
        tk.Label(f, text=key, width=10, anchor="w").pack(side=tk.LEFT)
        cb = ttk.Combobox(f, values=values, state="readonly", width=24)
        cb.pack(side=tk.LEFT, fill=tk.X, expand=True)
        cb.bind("<<ComboboxSelected>>",
                lambda e, k=key, c=cb, o=offset: self.on_combo(k, c.current() + o))
        return cb

    def add_slider(self, parent, key, lo, hi, res):
        f = tk.Frame(parent)
        f.pack(fill=tk.X, pady=1)
        tk.Label(f, text=key, width=10, anchor="w").pack(side=tk.LEFT)
        var = tk.DoubleVar(value=self.params[self.cur][key])
        sc = ttk.Scale(f, from_=lo, to=hi, variable=var, length=110,
                       command=lambda v, k=key: self.on_slide(k, v))
        sc.pack(side=tk.LEFT)
        ent = tk.Entry(f, width=6, justify="right")
        ent.pack(side=tk.LEFT, padx=(3, 0))
        ent.bind("<Return>", lambda e, k=key: self.on_entry(k))
        ent.bind("<FocusOut>", lambda e, k=key: self.on_entry(k))
        self.sliders[key] = (var, ent, res, lo, hi)
        return var

    # ------------------------------------------------------------ events
    def on_preset(self, _=None):
        name = self.cb_preset.get()
        if not messagebox.askyesno("Preset", "Nap preset '%s' cho ca %d emotion?" % (name, len(EMOTIONS))):
            return
        src = PRESETS[name]
        self.params = {e: copy.deepcopy(src[e]) for e in EMOTIONS}
        self.refresh_all()

    def on_emo(self, _=None):
        self.cur = self.cb_emo.get()
        self.refresh_all()

    def on_state(self, _=None):
        self.state = self.cb_state.get()
        self.draw()

    def on_anim(self):
        self.t = 0.0
        self.draw()

    def on_combo(self, key, idx):
        self.params[self.cur][key] = idx
        self.draw()

    @staticmethod
    def _fmt(v):
        return ("%d" % v) if isinstance(v, int) else ("%.2f" % v)

    def on_slide(self, key, v):
        if self._loading:
            return
        res = self.sliders[key][2]
        v = round(float(v) / res) * res if res < 1 else round(float(v))
        v = int(v) if res >= 1 else round(v, 2)
        self.params[self.cur][key] = v
        ent = self.sliders[key][1]
        ent.delete(0, tk.END)
        ent.insert(0, self._fmt(v))
        self.draw()

    def on_entry(self, key):
        if self._loading:
            return
        var, ent, res, lo, hi = self.sliders[key]
        try:
            v = float(ent.get().replace(",", "."))
        except ValueError:
            v = self.params[self.cur][key]
        v = max(lo, min(hi, v))
        v = int(round(v)) if res >= 1 else round(v, 2)
        self.params[self.cur][key] = v
        var.set(v)
        ent.delete(0, tk.END)
        ent.insert(0, self._fmt(v))
        self.draw()

    def refresh_all(self):
        self._loading = True
        p = self.params[self.cur]
        self.lbl_emo.config(text=self.cur)
        self.lbl_anim.config(text="Anim: " + ANIM.get(self.cur, "default"))
        self.cb_eye.set(EYE_STYLES[p["eyeStyle"]])
        self.cb_eyeR.set((["-1 - giong mat trai"] + EYE_STYLES)[p["eyeStyleR"] + 1])
        self.cb_lid.set(LIDS[p["lid"]])
        self.cb_mouth.set(MOUTH_STYLES[p["mouthStyle"]])
        self.cb_extra.set(EXTRAS[p["extra"]])
        self.cb_color.set(COLORS[p["color"]])
        for k, (var, ent, res, lo, hi) in self.sliders.items():
            v = p[k]
            var.set(v)
            ent.delete(0, tk.END)
            ent.insert(0, self._fmt(v))
        self._loading = False
        self.draw()

    # ------------------------------------------------------------ ve
    def draw(self):
        img = render_face(self.params, self.cur, self.state, self.t,
                          self.animate.get(), self.openv.get())
        out = screen_image(img, self.scale)
        self._photo = to_photo(out)
        self.canvas.delete("all")
        self.canvas.create_image(0, 0, anchor="nw", image=self._photo)

    def tick(self):
        if self.animate.get():
            self.t += 40.0
            self.draw()
        self._job = self.root.after(40, self.tick)

    # ------------------------------------------------------------ file
    def save_json(self):
        with open(SAVE_FILE, "w") as f:
            json.dump({"version": 2, "params": self.params}, f, indent=2)
        messagebox.showinfo("OK", "Da luu " + SAVE_FILE)

    def load_json(self, silent=False):
        if not os.path.exists(SAVE_FILE):
            return
        try:
            with open(SAVE_FILE) as f:
                data = json.load(f)
            if data.get("version") != 2:
                print("face_params.json: phien ban cu, bo qua")
                return
            src = data.get("params", {})
            for e in EMOTIONS:
                if e in src:
                    for k in BASE:
                        if k in src[e]:
                            self.params[e][k] = src[e][k]
                    normalize(self.params[e])
            if not silent:
                messagebox.showinfo("OK", "Da tai " + SAVE_FILE)
        except Exception as ex:
            if not silent:
                messagebox.showerror("Loi", str(ex))

    def reset(self):
        if not messagebox.askyesno("Reset", "Tra toan bo %d emotion ve mac dinh?" % len(EMOTIONS)):
            return
        self.params = {e: copy.deepcopy(DEFAULTS[e]) for e in EMOTIONS}
        self.refresh_all()

    def copy_cpp(self):
        txt = cpp_entry(self.cur, self.params[self.cur])
        self.root.clipboard_clear()
        self.root.clipboard_append(txt)
        messagebox.showinfo("OK", "Da copy dong C++ cua '%s' vao clipboard" % self.cur)

    def export_h(self):
        path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "face_params.h")
        export_header(self.params, path)
        messagebox.showinfo("OK", "Da xuat:\n" + path)

    # ------------------------------------------------------------ sheet
    def show_sheet(self):
        top = tk.Toplevel(self.root)
        top.title("%d emotion" % len(EMOTIONS))
        cell = 120
        cols = 8
        self._sheet_imgs = []
        for i, e in enumerate(EMOTIONS):
            img = screen_image(render_face(self.params, e, "IDLE", 0.0, False, 1.0), 1)
            img = img.resize((cell, cell), Image.LANCZOS)
            ph = to_photo(img)
            self._sheet_imgs.append(ph)
            f = tk.Frame(top)
            f.grid(row=i // cols, column=i % cols, padx=2, pady=2)
            tk.Label(f, image=ph, bg="#101012").pack()
            tk.Label(f, text=e, font=("DejaVu Sans", 8)).pack()
            f.bind("<Button-1>", lambda ev, n=e: self.pick_from_sheet(n))

    def pick_from_sheet(self, name):
        self.cur = name
        self.cb_emo.set(name)
        self.refresh_all()


def make_sheet(path="face_sheet.png"):
    params = {e: copy.deepcopy(DEFAULTS[e]) for e in EMOTIONS}
    if os.path.exists(SAVE_FILE):
        try:
            with open(SAVE_FILE) as f:
                src = json.load(f).get("params", {})
            for e in EMOTIONS:
                if e in src:
                    params[e].update({k: src[e][k] for k in BASE if k in src[e]})
                    normalize(params[e])
        except Exception:
            pass
    cols, cell = 8, 150
    rows = (len(EMOTIONS) + cols - 1) // cols
    out = Image.new("RGB", (cols * cell, rows * (cell + 16)), (24, 24, 26))
    d = ImageDraw.Draw(out)
    fnt = ImageFont.load_default(size=13)
    for i, e in enumerate(EMOTIONS):
        img = screen_image(render_face(params, e, "IDLE", 0.0, False, 1.0), 1)
        img = img.resize((cell - 6, cell - 6), Image.LANCZOS)
        x = (i % cols) * cell + 3
        y = (i // cols) * (cell + 16) + 2
        out.paste(img, (x, y))
        d.text((x + 4, y + cell - 2), e, font=fnt, fill=(210, 210, 210))
    out.save(path)
    print("saved", path)


def main():
    if "--sheet" in sys.argv:
        make_sheet()
        return
    if "--preview" in sys.argv:
        import copy
        # doc tham so: --preview EMO [t_ms]
        i = sys.argv.index("--preview")
        emo = sys.argv[i + 1] if i + 1 < len(sys.argv) else "dizzy"
        t_ms = int(sys.argv[i + 2]) if i + 2 < len(sys.argv) else 400
        params = {e: copy.deepcopy(DEFAULTS[e]) for e in EMOTIONS}
        if os.path.exists(SAVE_FILE):
            try:
                data = json.load(open(SAVE_FILE))
                src = data.get("params", {})
                for e in EMOTIONS:
                    if e in src:
                        params[e].update({k: src[e][k] for k in BASE if k in src[e]})
                        normalize(params[e])
            except Exception:
                pass
        img = render_face(params, emo, "IDLE", float(t_ms), True, 1.0)
        out = screen_image(img, 2)
        path = "preview_%s.png" % emo
        out.save(path)
        print("saved", path)
        return
    root = tk.Tk()
    Tuner(root)
    root.mainloop()


if __name__ == "__main__":
    main()
