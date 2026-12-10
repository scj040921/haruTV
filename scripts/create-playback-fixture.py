"""Generate a small local video for Electron playback regression; no downloads."""
import argparse
from pathlib import Path
import shutil
import subprocess

parser = argparse.ArgumentParser()
parser.add_argument('--ffmpeg-path')
args = parser.parse_args()
binary = args.ffmpeg_path or shutil.which('ffmpeg')
if not binary:
    try:
        import imageio_ffmpeg
        binary = imageio_ffmpeg.get_ffmpeg_exe()
    except ImportError:
        parser.error('Provide --ffmpeg-path or install ffmpeg/imageio-ffmpeg locally.')
output = Path(__file__).resolve().parent.parent / 'output' / 'playwright' / 'playback-fixture.webm'
output.parent.mkdir(parents=True, exist_ok=True)
subprocess.run([
    binary, '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10', '-t', '30',
    '-an', '-c:v', 'libvpx-vp9', '-b:v', '80k', str(output),
], check=True, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
print(output)
