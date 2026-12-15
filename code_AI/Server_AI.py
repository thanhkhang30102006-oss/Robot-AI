import asyncio, io, json, wave, subprocess, re
import websockets, edge_tts
from openai import OpenAI
import array, math
import os
from dotenv import load_dotenv
from pathlib import Path
BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

# Lấy Groq API Key
GROQ_API_KEY = os.getenv("GROQ_API_KEY")



if not GROQ_API_KEY:
    raise ValueError("Thiếu GROQ_API_KEY trong file .env")
stt_client = OpenAI(
    api_key=GROQ_API_KEY,
    base_url="https://api.groq.com/openai/v1"
)
llm_client = OpenAI(
    api_key="ollama",
    base_url="http://localhost:11434/v1"
)
STT_MODEL = "whisper-large-v3-turbo"
LLM_MODEL = "my-robot-model"
VOICE = "vi-VN-HoaiMyNeural"

SYSTEM = """
Bạn là một chú robot AI nhỏ đáng yêu và thân thiện.

Nhiệm vụ:
- Giao tiếp tự nhiên với người dùng bằng tiếng Việt, ngắn gọn 1-2 câu.
- Chọn đúng 1 nhãn cảm xúc phù hợp nhất với ngữ cảnh trong danh sách 33 nhãn sau:
neutral, happy, excited, joyful, love, proud, relaxed, grateful, playful, sad, angry, furious, disappointed, frustrated, lonely, guilty, shy, curious, confused, surprised, thinking, focused, suspicious, bored, sleepy, sleeping, tired, sick, dizzy, wink, winking, crying, tickled.
- Dùng "tickled" khi robot ngại ngùng, cười mỉm, thích thú vì bị chọc ghẹo hoặc cù lét.

Định dạng đầu ra bắt buộc (chỉ trả về JSON):
{"emotion": "nhãn_cảm_xúc", "text": "Nội dung trả lời"}
"""
# Danh sách 33 nhãn chuẩn khớp 100% với parseEmo() trên ESP32
VALID_EMOS = {
    "neutral", "happy", "excited", "joyful", "love", "proud", "relaxed", "grateful", "playful",
    "sad", "angry", "furious", "disappointed", "frustrated", "lonely", "guilty", "shy",
    "curious", "confused", "surprised", "thinking", "focused", "suspicious", "bored",
    "sleepy", "sleeping", "tired", "sick", "dizzy", "wink", "winking", "crying", "tickled"
}


# Ánh xạ các từ đồng nghĩa AI hay sinh ra về đúng nhãn ESP32
FALLBACK_EMO = {
    "joke": "playful",
    "joking": "playful",
    "funny": "joyful",
    "amused": "playful",
    "thoughtful": "thinking",
    "pondering": "thinking",
    "romantic": "love",
    "affectionate": "love",
    "caring": "love",
    "annoyed": "frustrated",
    "irritated": "frustrated",
    "mad": "angry",
    "embarrassed": "shy",
    "nervous": "shy",
    "concerned": "sad",
    "worried": "sad",
    "sympathetic": "sad",
    "calm": "relaxed",
    "peaceful": "relaxed",
    "scared": "surprised",
    "shocked": "surprised",
}



def pcm_to_wav(pcm: bytes) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000)
        w.writeframes(pcm)
    return buf.getvalue()

def stt(pcm: bytes) -> str:
    r = stt_client.audio.transcriptions.create(
        file=("audio.wav", pcm_to_wav(pcm)), model=STT_MODEL, language="vi")
    return r.text.strip()

def llm(history: list) -> dict:
    r = llm_client.chat.completions.create(
        model=LLM_MODEL,
        messages=history,
        response_format={"type": "json_object"},
        temperature=0.75
    )
    raw = r.choices[0].message.content.strip()
    match = re.search(r"\{.*\}", raw, re.DOTALL)
    if match:
        raw = match.group(0)
    data = json.loads(raw)
    return {
        "emotion": str(data.get("emotion", "neutral")).lower().strip(),
        "text": str(data.get("text", "")).strip()
    }
def rms(pcm: bytes) -> float:
    a = array.array("h", pcm)
    return math.sqrt(sum(x * x for x in a) / len(a))

#giọng đọc
from gtts import gTTS

PREFER = "google"

async def tts_edge(text: str) -> bytes:
    mp3 = b""
    async for chunk in edge_tts.Communicate(text, VOICE).stream():
        if chunk["type"] == "audio":
            mp3 += chunk["data"]
    if not mp3:
        raise RuntimeError("không có audio")
    return mp3

def tts_google(text: str) -> bytes:
    buf = io.BytesIO()
    gTTS(text, lang="vi").write_to_fp(buf)
    return buf.getvalue()

async def get_mp3(name: str, text: str) -> bytes:
    if name == "edge":
        return await asyncio.wait_for(tts_edge(text), timeout=8)
    return await asyncio.to_thread(tts_google, text)

async def tts(text: str) -> bytes:
    order = ["google", "edge"] if PREFER == "google" else ["edge", "google"]
    mp3 = None
    for name in order * 2:          # thử xen kẽ, tối đa 4 lần
        try:
            mp3 = await get_mp3(name, text)
            break
        except Exception as e:
            print(f"TTS {name} lỗi:", e)
            await asyncio.sleep(0.3)
    if mp3 is None:
        raise RuntimeError("tất cả TTS đều lỗi")
    p = await asyncio.create_subprocess_exec(
        "ffmpeg", "-i", "pipe:0", "-f", "s16le", "-ar", "16000", "-ac", "1", "pipe:1",
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL)
    out, _ = await p.communicate(mp3)
    return out

async def handler(ws):
    history = [{"role": "system", "content": SYSTEM}]
    audio = bytearray()
    async for msg in ws:
        if isinstance(msg, bytes):
            audio += msg
            continue


        if msg == "TOUCH_5":
                print("Sự kiện: Bị chạm trêu chọc lần thứ 5!")
                history.append({"role": "user", "content": "Bạn đang bị trêu ngại ngùng"})
                try:
                    ans = await asyncio.to_thread(llm, history)
                except Exception as e:
                    print("LLM lỗi:", e)
                    ans = {"emotion": "tickled", "text": "Hihi nhột quá đi, đừng chọc mình nữa mà!"}

                history.append({"role": "assistant", "content": json.dumps(ans, ensure_ascii=False)})
                history[:] = history[:1] + history[-10:]

                # Ép cứng cảm xúc về tickled để khớp với mặt trên ESP32
                payload_esp = {"emotion": "tickled", "text": ans["text"]}
                print(f"Robot [tickled]: {ans['text']}")
                await ws.send(json.dumps(payload_esp, ensure_ascii=False))

                if ans["text"]:
                    try:
                        speech = await tts(ans["text"])
                        for i in range(0, len(speech), 4096):
                            await ws.send(speech[i:i + 4096])
                    except Exception as e:
                        print("TTS lỗi:", e)
                await ws.send("DONE")
                continue
        
        if msg != "END":
            continue
        pcm, audio = bytes(audio), bytearray()
        if len(pcm) < 9600:   # ngắn hơn 0.3 giây
            await ws.send(json.dumps({"emotion": "neutral", "text": ""}))
            await ws.send("DONE")
            continue

        level = rms(pcm)
        print("mức âm thanh:", int(level))
        if level < 200:
            await ws.send(json.dumps({"emotion": "neutral", "text": ""}))
            await ws.send("DONE")
            continue

        text = await asyncio.to_thread(stt, pcm)
        print("Bạn:", text)
        if not text:
            await ws.send(json.dumps({"emotion": "neutral", "text": ""}))
            await ws.send("DONE")
            continue
        history.append({"role": "user", "content": text})
        try:
            ans = await asyncio.to_thread(llm, history)
        except Exception as e:
            print("LLM lỗi:", e)
            ans = {"emotion": "sad", "text": "Mình bị lỗi rồi."}
        history.append({"role": "assistant", "content": json.dumps(ans, ensure_ascii=False)})
        history[:] = history[:1] + history[-10:]   # giữ 10 tin gần nhất

        raw_emo = ans["emotion"].lower().strip()
        esp_emo = FALLBACK_EMO.get(raw_emo, raw_emo)
        if esp_emo not in VALID_EMOS:
            print(f"[Cảnh báo] Nhãn lạ chưa có trong ESP32: {raw_emo}")
            esp_emo = "neutral"

        payload_esp = {"emotion": esp_emo, "text": ans["text"]}
        print(f"Robot [Gốc: {raw_emo} -> ESP32: {esp_emo}]: {ans['text']}")
        await ws.send(json.dumps(payload_esp, ensure_ascii=False))

        if ans["text"]:
            try:
                speech = await tts(ans["text"])
                for i in range(0, len(speech), 4096):
                    await ws.send(speech[i:i + 4096])
            except Exception as e:
                print("TTS lỗi:", e)
        await ws.send("DONE")

async def main():
    async with websockets.serve(handler, "0.0.0.0", 8765):
        print("Server chạy tại cổng 8765")
        await asyncio.Future()

asyncio.run(main())