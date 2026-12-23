# Yui's frames

How the pictures in `src/companion/frames` were made from the owner's video (the video itself isn't kept here).
Run in one folder, with the video's frames in `f/001.png` and up, and `isnet-anime.onnx` (from rembg) in `m/`:

1. `seg.py` finds her in each frame
2. `reg.py` follows her head, which says how far the camera has zoomed in
3. `matte.py` cuts her out cleanly (hair, tail, gaps)
4. `reg2.py` lines the sitting frames up on her legs
5. `norm.py` puts every frame at one size and spot, and fills in what the zoom cropped (boots, horn tips) from her other frames
6. `export.py` saves the WebP frames and `src/companion/frames.js`

`actor.js` has the frame numbers of each part (`SPOTS`).
