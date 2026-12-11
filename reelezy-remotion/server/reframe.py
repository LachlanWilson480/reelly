#!/usr/bin/env python3
"""Finds where the faces are in a wide clip, so it can be cropped to portrait following the person.

Reads small grey frames from ffmpeg (4 a second) and prints JSON: {"points": [[seconds, centre_x_share], ...]}
where centre_x_share is 0 (left edge) to 1 (right edge). Prints {"points": []} when no face is found.
Usage: reframe.py <ffmpeg> <video> <start> <length>
"""
import json, subprocess, sys
import numpy as np
import cv2

def cascade():
    paths = []
    try:
        paths.append(cv2.data.haarcascades + 'haarcascade_frontalface_default.xml')
    except Exception:
        pass
    paths += ['/usr/share/opencv4/haarcascades/haarcascade_frontalface_default.xml',
              '/usr/share/opencv/haarcascades/haarcascade_frontalface_default.xml']
    for p in paths:
        c = cv2.CascadeClassifier(p)
        if not c.empty():
            return c
    return None

def main():
    ffmpeg, video, start, length = sys.argv[1], sys.argv[2], float(sys.argv[3]), float(sys.argv[4])
    det = cascade()
    if det is None:
        print(json.dumps({"points": [], "error": "no face model"})); return
    W, H, FPS = 480, 270, 4
    args = [ffmpeg, '-v', 'error']
    if start > 0: args += ['-ss', str(start)]
    if length > 0: args += ['-t', str(length)]
    # Fitted inside 480x270 then padded, so any wide shape works
    args += ['-i', video, '-an', '-vf', f'fps={FPS},scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2,format=gray', '-f', 'rawvideo', '-']
    raw = subprocess.run(args, stdout=subprocess.PIPE, check=True, timeout=600).stdout
    n = len(raw) // (W * H)
    # Width of the real picture inside the padding, to turn positions into shares of the picture
    probe = subprocess.run([ffmpeg.replace('ffmpeg', 'ffprobe'), '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:stream_side_data=rotation', '-of', 'json', video], stdout=subprocess.PIPE, timeout=60).stdout
    try:
        st = json.loads(probe)['streams'][0]
        vw, vh = st['width'], st['height']
        rot = 0
        for sd in st.get('side_data_list', []) or []:
            rot = abs(int(sd.get('rotation', 0))) % 180
        if rot == 90: vw, vh = vh, vw
    except Exception:
        vw, vh = 16, 9
    scale = min(W / vw, H / vh)
    pw = vw * scale
    x0 = (W - pw) / 2
    pts = []
    for i in range(n):
        f = np.frombuffer(raw, dtype=np.uint8, count=W * H, offset=i * W * H).reshape(H, W)
        faces = det.detectMultiScale(f, scaleFactor=1.12, minNeighbors=5, minSize=(22, 22))
        if len(faces) == 0:
            continue
        # The biggest face is the one the video is about
        x, y, w, h = max(faces, key=lambda r: r[2] * r[3])
        cx = (x + w / 2 - x0) / pw
        pts.append([round(i / FPS, 2), round(min(1.0, max(0.0, cx)), 4)])
    # Ignore clips where faces only show now and then
    if n == 0 or len(pts) < max(2, n * 0.25):
        print(json.dumps({"points": []})); return
    print(json.dumps({"points": pts}))

if __name__ == '__main__':
    main()
