import { Controller, Get } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { sarvamConfigured } from '../../services/sarvam/sarvam';

/** Liveness for Cloud Run and the uptime check. Says whether Sarvam is configured, never the key. */
@Controller('health')
export class HealthController {
    @Get()
    @SkipThrottle()
    health() {
        return { ok: true, sarvam: sarvamConfigured() };
    }
}
