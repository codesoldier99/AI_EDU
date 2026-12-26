"""隔离解码上传件，向父进程仅输出单页 PNG。"""
import io
import sys
import math
from PIL import Image, ImageOps

SIDE = 1600
MAX_PIXELS = 20_000_000


def boxes(data):
    """按 ISO BMFF 的长度字段读取同一层容器，不复制视频内容。"""
    while data:
        if len(data) < 8:
            raise ValueError
        n, kind = int.from_bytes(data[:4], "big"), bytes(data[4:8])
        start = 8
        if n == 1:
            start, n = 16, int.from_bytes(data[8:16], "big")
        elif n == 0:
            n = len(data)
        if n < start or n > len(data):
            raise ValueError
        yield kind, data[start:n]
        data = data[n:]


def validate_mp4(raw):
    header = media = video = False
    for name, data in boxes(memoryview(raw)):
        if name == b"ftyp" and len(data) >= 8:
            header = bytes(data[:4]) in (b"isom", b"iso2", b"mp41", b"mp42", b"avc1", b"M4V ",
                                          b"iso4", b"iso5", b"iso6", b"iso8", b"dash")
        if name == b"mdat" and data:
            media = True
        if name == b"moov":
            for track, body in boxes(data):
                if track != b"trak":
                    continue
                for section, payload in boxes(body):
                    if section == b"mdia":
                        for key, info in boxes(payload):
                            if key == b"hdlr" and info[8:12] == b"vide":
                                video = True
    if not (header and media and video):
        raise ValueError


def render(data, kind, page):
    if kind == "pdf":
        import pypdfium2 as pdf
        with pdf.PdfDocument(data) as doc:
            count = len(doc)
            if page < 1 or page > count:
                raise ValueError
            pdf_page = doc[page-1]
            w, h = pdf_page.get_size()
            if not all(math.isfinite(s) and 1 <= s <= 50000 for s in (w,h)):
                raise ValueError
            bitmap = pdf_page.render(scale=min(2.0, SIDE / max(w,h)), draw_annots=False)
            frame = bitmap.to_pil().convert("RGB")
            bitmap.close()
            pdf_page.close()
    else:
        count = 1
        if page != 1 or kind not in ("jpg","png"):
            raise ValueError
        with Image.open(io.BytesIO(data),formats=["PNG" if kind=="png" else "JPEG"]) as src:
            if src.width*src.height > MAX_PIXELS or getattr(src,"is_animated",False):
                raise ValueError
            src.thumbnail((SIDE,SIDE))
            rgba = ImageOps.exif_transpose(src).convert("RGBA")
            frame = Image.new("RGB",rgba.size,"white")
            frame.paste(rgba,mask=rgba.getchannel("A"))
    clean = Image.new("RGB",frame.size)
    clean.paste(frame)
    buf = io.BytesIO()
    clean.save(buf,"PNG")
    return count,buf.getvalue()


if __name__ == "__main__":
    try:
        raw, kind = sys.stdin.buffer.read(), sys.argv[1]
        if sys.argv[2] == "validate":
            if kind == "mp4":
                validate_mp4(raw)
            else:
                render(raw, kind, 1)
        else:
            n, data = render(raw, kind, int(sys.argv[2]))
            sys.stdout.buffer.write(n.to_bytes(4,"big")+data)
    except Exception:
        sys.exit(1)
