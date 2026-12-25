import { Body, Controller, ForbiddenException, Get, HttpCode, HttpStatus, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';
import { OptionalLearnerGuard } from '../learner/learner.guard';
import { SESSION_HEADER, clearLearnerCookie, setLearnerCookie } from '../learner/learner-session';
import { AccountService } from './account.service';

export class LoginDto {
    @IsEmail()
    @MaxLength(320)
    email: string;

    @IsString()
    @MinLength(1)
    @MaxLength(200)
    password: string;
}

const requireSessionHeader = (req: Request) => {
    if (req.headers[SESSION_HEADER] !== '1') throw new ForbiddenException('Missing session header.');
};

/**
 * Sign in to an existing account. Signing in switches this browser's learner cookie to the account's learner, so the
 * learner's courses, progress and notes follow them. Signing out drops the cookie; the next write starts a new
 * anonymous learner.
 */
@Controller('account')
export class AccountController {
    constructor(private readonly accounts: AccountService) {}

    @Post('login')
    @HttpCode(HttpStatus.OK)
    @Throttle({ default: { ttl: 15 * 60_000, limit: 10 } })
    async login(@Req() req: Request, @Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
        requireSessionHeader(req);
        const r = await this.accounts.login(dto.email, dto.password);
        if (!r) throw new UnauthorizedException('That email and password do not match an account.');
        setLearnerCookie(res, r.learnerId);
        return { message: 'Signed in.', statusCode: HttpStatus.OK, data: r.account };
    }

    @Get('me')
    @UseGuards(OptionalLearnerGuard)
    async me(@Req() req: Request & { coachUser?: { id: string } }, @Res({ passthrough: true }) res: Response) {
        res.setHeader('Cache-Control', 'private, no-store');
        const id = req.coachUser?.id;
        return { message: 'Account.', statusCode: HttpStatus.OK, data: id ? await this.accounts.byLearner(id) : null };
    }

    @Post('logout')
    @HttpCode(HttpStatus.OK)
    logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
        requireSessionHeader(req);
        clearLearnerCookie(res);
        return { message: 'Signed out.', statusCode: HttpStatus.OK, data: null };
    }
}
