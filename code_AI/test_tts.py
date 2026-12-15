import asyncio, time, io
import edge_tts
from gtts import gTTS

async def edge(text):
    n = 0
    async for c in edge_tts.Communicate(text, "vi-VN-HoaiMyNeural").stream():
        if c["type"] == "audio":
            n += len(c["data"])
    if n == 0:
        raise RuntimeError("không có audio")
    return n

def google(text):
    buf = io.BytesIO()
    gTTS(text, lang="vi").write_to_fp(buf)
    return len(buf.getvalue())

async def main():
    for i in range(1, 7):
        t = time.time()
        try:
            n = await edge(f"Đây là câu thử số {i}")
            print(i, "Edge OK", n, "byte", round(time.time() - t, 1), "s")
        except Exception as e:
            print(i, "Edge LỖI:", e)
        t = time.time()
        try:
            n = await asyncio.to_thread(google, f"Đây là câu thử số {i}")
            print(i, "Google OK", n, "byte", round(time.time() - t, 1), "s")
        except Exception as e:
            print(i, "Google LỖI:", e)
        await asyncio.sleep(2)

asyncio.run(main())