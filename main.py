from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from routers import auth, web, temp_notebooks, notebooks, secrets, shares, images
from utils.controller import controller as c
from fastapi.middleware.cors import CORSMiddleware


# FastAPI stuff
app = FastAPI(
    name="writejs",
    docs_url=c.SWAGGER_URL,
    redoc_url=c.REDOC_URL,
    openapi_url=c.OPENAPI_URL,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:8000", "http://localhost:38211", "http://127.0.0.1:38211"],
    allow_methods=["*"],
    allow_headers=["*"],
    allow_credentials=True,
)

@app.middleware("http")
async def cache_headers(request, call_next):
    """Without Cache-Control Safari caches files heuristically and keeps serving old versions.
    Content-versioned static files (?v=, see utils/static_files.py) never change, everything else
    (pages, unversioned files, API) must be revalidated with the server on every use."""
    response = await call_next(request)
    if "cache-control" not in response.headers:
        if request.url.path.startswith("/static/") and "v" in request.query_params:
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        else:
            response.headers["Cache-Control"] = "no-cache"
    return response


# Templates and static files
templates = Jinja2Templates(directory="static")
app.mount("/static", StaticFiles(directory="static"), name="static")

# Routers
# app.include_router(web.router, prefix="", tags=["web"], include_in_schema=False)
app.include_router(web.router, prefix="", tags=["web"], include_in_schema=True)
app.include_router(auth.router, prefix="/api/auth", tags=["Auth"])

# the notebook as a single blob, kept for devices that move their notebook to the documents below
app.include_router(temp_notebooks.router, prefix="/api/notebooks", tags=["Notebooks"])
app.include_router(notebooks.router, prefix="/api/notebooks", tags=["Notebooks"])
app.include_router(secrets.router, prefix="/api/secrets", tags=["Script secrets"])
app.include_router(shares.router, prefix="/api/shares", tags=["Sharing"])
app.include_router(images.router, prefix="/api/images", tags=["Images"])
