# Third-Party Notices & Attribution

## OmniRoute (Architectural & Design Reference)
ModifyRoute is an independently engineered, simplified, and performance-optimized personal AI gateway inspired by **OmniRoute** (`https://github.com/cheaper-inference/OmniRoute`, v3.8.55, commit `cc595e50`).

Where protocol conventions, error payload shapes, or provider preset metadata draw upon OmniRoute's open-source MIT repository, the original copyright and license notice is preserved below:

```
MIT License

Copyright (c) 2026 Cheaper Inference - Created by Diego Souza https://github.com/diegosouzapw

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.
```

## Independent Implementations (Track B)
- All UI components and CSS design tokens in `frontend/src/` were authored independently without copying `packages/ui-kit` from OmniRoute.
- The routing engine, error classifier, dual-mode persistence layer, and two-user authentication layer in `backend/src/` were authored independently.

## Open-Source Dependencies
- **Hono** & **@hono/node-server** — MIT License
- **React** & **React DOM** — MIT License
- **Vite** & **@vitejs/plugin-react** — MIT License
- **Tailwind CSS** — MIT License
- **Lucide React** — ISC License
- **Zod** — MIT License
- **node-postgres (`pg`)** — MIT License
- **Vitest** — MIT License
- **Electron** — MIT License
