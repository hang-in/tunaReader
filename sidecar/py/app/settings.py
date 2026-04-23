from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    sidecar_host: str = "127.0.0.1"
    sidecar_port: int = 8001
    log_level: str = "info"

    class Config:
        env_prefix = "SIDECAR_"
        env_file = ".env"
        extra = "ignore"


settings = Settings()
