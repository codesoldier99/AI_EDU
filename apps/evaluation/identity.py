"""演示登录和正式验签互斥。角色由本模块的项目授权表决定。"""
import os
import secrets
import time
from pathlib import Path

import jwt
from cryptography.hazmat.primitives.asymmetric.rsa import RSAPublicKey
from cryptography.hazmat.primitives.serialization import load_pem_public_key
from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from packages.evaluation.demo import IDENTITIES
from packages.evaluation.repository import RuleError

bearer = HTTPBearer(auto_error=False)


class Identity:
    def __init__(self, demo):
        self.demo = demo
        if demo:
            self.algorithm = "HS256"
            self.key = secrets.token_bytes(48)
            self.issuer = "ai-edu-local-evaluation"
            self.aud = "evaluation-demo"
        else:
            self.algorithm = "RS256"
            self.key = load_pem_public_key(Path(os.environ["EV_PUBLIC_KEY_FILE"]).read_bytes())
            if not isinstance(self.key, RSAPublicKey) or self.key.key_size < 2048:
                raise ValueError("请配置至少 2048 位的 RSA 验签公钥。")
            self.issuer = os.environ["EV_ISSUER"]
            self.aud = os.environ["EV_AUDIENCE"]
            if not self.issuer.strip() or not self.aud.strip():
                raise ValueError("签发方和受众不能为空。")

    def sign_demo(self, actor, imported=False):
        if not self.demo or (actor not in IDENTITIES and not imported):
            raise RuleError("演示身份不可用。", 403)
        now = int(time.time())
        return jwt.encode({"iss": self.issuer, "aud": self.aud, "sub": actor,
            "iat": now, "exp": now + 7200}, self.key, algorithm="HS256")

    def subject(self, credentials: HTTPAuthorizationCredentials | None = Depends(bearer)):
        if credentials:
            try:
                claims = jwt.decode(credentials.credentials, self.key, algorithms=[self.algorithm],
                    audience=self.aud, issuer=self.issuer, options={"require": ["exp", "sub", "iat"]})
                if (isinstance(claims["sub"], str) and 0 < len(claims["sub"]) <= 96
                        and claims["sub"].strip() == claims["sub"] and claims["sub"].isprintable()):
                    return claims["sub"]
            except (jwt.InvalidTokenError, TypeError, ValueError, OverflowError):
                pass
        raise RuleError("请重新登录。", 401)
