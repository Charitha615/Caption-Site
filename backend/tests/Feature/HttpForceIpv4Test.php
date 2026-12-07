<?php

namespace Tests\Feature;

use App\Providers\AppServiceProvider;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class HttpForceIpv4Test extends TestCase
{
    public function test_outgoing_calls_use_ipv4_only_when_turned_on(): void
    {
        config(['services.http_force_ipv4' => true]);
        (new AppServiceProvider($this->app))->boot();

        $this->assertSame('v4', Http::withHeaders([])->getOptions()['force_ip_resolve'] ?? null);
    }

    public function test_off_by_default(): void
    {
        $this->assertFalse(config('services.http_force_ipv4'));
        $this->assertArrayNotHasKey('force_ip_resolve', Http::withHeaders([])->getOptions());
    }
}
