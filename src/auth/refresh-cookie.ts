import type { Response } from 'express';

/** HttpOnly Cookie 名：只用于 refresh，不给 JS 读 */
export const REFRESH_COOKIE_NAME = 'refresh_token';

const REFRESH_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** 登录 / 旋转成功后写入 refresh Cookie */
export function setRefreshCookie(res: Response, refreshToken: string) {
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/auth',
    maxAge: REFRESH_MAX_AGE_MS,
  });
}

/** 退出时清除 Cookie */
export function clearRefreshCookie(res: Response) {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/auth',
  });
}
