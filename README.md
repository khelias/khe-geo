# khe-geo

[![CI](https://github.com/khelias/khe-geo/actions/workflows/ci.yml/badge.svg)](https://github.com/khelias/khe-geo/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@khelias/geo)](https://www.npmjs.com/package/@khelias/geo)

Estonian buildings for a web page, from the state's open data: find an address, get the building's shape and what the register knows of it, and learn where its walls, roof, windows and doors are. It was made for the snow globe at [kuul.khe.ee](https://kuul.khe.ee).

## How it works

- `scripts/geo3d_tiles.py` cuts the national LoD2 building set of Maa- ja Ruumiamet into tiles of 500 m (`v1`) and, for a page that has to open on a slow network, into packed ones of 250 m (`v2`). `scripts/geo3d-upload.mjs` puts them into an R2 bucket.
- `scripts/heights.py` and `scripts/found.py` read the chimneys of homes from the laser points of Maa- ja Ruumiamet, for the page to ask beside a tile.
- `@khelias/geo/tiles` answers a tile's request from that bucket in a Cloudflare Worker. The page asks its own site for `/api/eelvaade/<v1, v2 or found>/<x>_<y>`, so the Worker mounts it there.
- `@khelias/geo/state/*` asks, from the visitor's own browser, the address search (In-ADS), the building register (EHR), whose outline stands in for a missing shape, the tiles, and the streets, paved ground and road plots round a house.
- `@khelias/geo/house/*` works out what the shapes do not say: which walls and roofs belong together, where a front door and windows fit, which side is most likely the front, how many homes a row house has and where each one's door is, which lower roof is a porch or a carport, and what a touch on a door, a window or such a roof puts right. A few of its files make three.js shapes, so `three` is an optional peer dependency.

How a house looks, its boards, brick, snow or colours, is left to whoever draws it.

## Run it

```
npm ci
bash scripts/check.sh
```

## Licence

MIT for the code. The data is Maa- ja Ruumiamet's and the building register's: a page that shows it names them as its source.
