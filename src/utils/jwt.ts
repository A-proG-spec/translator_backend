import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

export interface AccessTokenPayload {
    sub: string;
    tv: number;
}

export function signAccessToken(userId: string, tokenVersion: number): string {
    const payload: AccessTokenPayload = { sub: userId, tv: tokenVersion };
    return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
        expiresIn: env.ACCESS_TOKEN_TTL as jwt.SignOptions['expiresIn'],
    });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET) as jwt.JwtPayload;
    if (typeof decoded.sub !== 'string' || typeof decoded.tv !== 'number') {
        throw new Error('malformed token');
    }
    return { sub: decoded.sub, tv: decoded.tv };
}