import jsQR from 'jsqr';
import { useEffect, useRef, useState } from 'react';
import { decodeDoorCode } from '../../../shared/checkin.js';

const CAMERA_ERRORS = {
  NotAllowedError: 'Camera access was refused. Allow it in your browser settings, or paste the code below.',
  NotFoundError: 'This device has no camera. Paste the code below instead.',
  NotReadableError: 'Another app is using the camera. Close it and try again, or paste the code below.',
};

/** Live camera view that calls `onCode` with the first BlockFest code it sees. */
export default function Scanner({ onCode, onStop }) {
  const video = useRef(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let stream;
    let timer;
    let stopped = false;
    const stopCamera = () => stream?.getTracks().forEach((track) => track.stop());
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true });

    function look() {
      const { videoWidth, videoHeight } = video.current;
      if (videoWidth) {
        // Dense codes need detail, but full HD frames are too slow to decode on phones.
        const scale = Math.min(1, 900 / Math.max(videoWidth, videoHeight));
        canvas.width = Math.round(videoWidth * scale);
        canvas.height = Math.round(videoHeight * scale);
        context.drawImage(video.current, 0, 0, canvas.width, canvas.height);
        const { data, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);
        const text = jsQR(data, width, height, { inversionAttempts: 'dontInvert' })?.data;
        if (text && decodeDoorCode(text)) return onCode(text);
      }
      timer = setTimeout(look, 150);
    }

    async function start() {
      try {
        if (!navigator.mediaDevices) throw new DOMException('', 'NotFoundError');
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } } });
        if (stopped) return stopCamera();
        video.current.srcObject = stream;
        await video.current.play();
        look();
      } catch (failure) {
        stopCamera(); // it may be on already, for example when a phone in power saving refuses to play video
        if (!stopped) setError(CAMERA_ERRORS[failure.name] ?? 'The camera did not start. Paste the code below instead.');
      }
    }

    start();
    return () => {
      stopped = true;
      clearTimeout(timer);
      stopCamera();
    };
  }, [onCode]);

  return (
    <div className="scanner">
      {error ? <p role="alert">{error}</p> : <video ref={video} muted playsInline aria-label="Camera view" />}
      <button className="button quiet" onClick={onStop}>{error ? 'Close' : 'Stop camera'}</button>
    </div>
  );
}
