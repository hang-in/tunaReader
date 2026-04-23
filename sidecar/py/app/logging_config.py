import logging
import json
import os


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        return json.dumps({
            "level": record.levelname,
            "name": record.name,
            "message": record.getMessage(),
        })


def configure_logging(level: str = "info") -> None:
    numeric_level = getattr(logging, level.upper(), logging.INFO)
    handler = logging.StreamHandler()
    if os.getenv("NODE_ENV") == "production":
        handler.setFormatter(JsonFormatter())
    logging.basicConfig(level=numeric_level, handlers=[handler])
