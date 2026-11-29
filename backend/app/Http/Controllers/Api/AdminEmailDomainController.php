<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BlockedEmailDomain;
use App\Models\User;
use App\Support\AppLog;
use App\Traits\ApiResponseTrait;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;

/**
 * Admins: email domains that can't sign up or get the trial (temp mail the lists don't know yet),
 * with how many accounts already use each one.
 */
class AdminEmailDomainController extends Controller
{
    use ApiResponseTrait;

    public function index(): JsonResponse
    {
        $domains = BlockedEmailDomain::with('creator:id,name')->latest('updated_at')->limit(500)->get();

        return $this->successResponse([
            'domains' => $domains->map(fn (BlockedEmailDomain $d) => [
                'domain' => $d->domain,
                'source' => $d->source,
                'by' => $d->creator?->name,
                'accounts' => $this->accounts($d->domain),
                'created_at' => $d->created_at?->toISOString(),
            ]),
        ], 'Blocked email domains');
    }

    public function store(Request $request): JsonResponse
    {
        $input = (string) $request->validate(['domain' => ['required', 'string', 'max:255']])['domain'];
        $domain = BlockedEmailDomain::normalize($input);
        if (! preg_match('/^[a-z0-9-]+(\.[a-z0-9-]+)+$/', $domain)) {
            return $this->errorResponse('Enter a domain like temp-mail.com (or an email address on it).', 422, ['domain' => ['Enter a domain like temp-mail.com.']]);
        }
        if (in_array($domain, ['gmail.com', 'googlemail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'icloud.com'], true)) {
            return $this->errorResponse("{$domain} is a real mail provider and can't be blocked.", 422, ['domain' => ["{$domain} is a real mail provider."]]);
        }

        $blocked = BlockedEmailDomain::updateOrCreate(['domain' => $domain], ['source' => BlockedEmailDomain::SOURCE_ADMIN, 'created_by' => $request->user()->id]);
        Cache::forget("email-domain:{$domain}");
        AppLog::info('admin.email_domain_blocked', ['admin' => $request->user()->uuid, 'domain' => $domain]);

        return $this->successResponse(['domain' => $blocked->domain, 'accounts' => $this->accounts($domain)], "{$domain} is blocked.", 201);
    }

    public function destroy(Request $request, string $domain): JsonResponse
    {
        $domain = BlockedEmailDomain::normalize($domain);
        // Kept as "allowed", so the live check never blocks it again.
        BlockedEmailDomain::updateOrCreate(['domain' => $domain], ['source' => BlockedEmailDomain::SOURCE_ALLOWED, 'created_by' => $request->user()->id]);
        Cache::forget("email-domain:{$domain}");
        AppLog::info('admin.email_domain_unblocked', ['admin' => $request->user()->uuid, 'domain' => $domain]);

        return $this->successResponse(['domain' => $domain], "{$domain} is no longer blocked.");
    }

    /** Accounts with an email on this domain (or a subdomain of it). */
    private function accounts(string $domain): int
    {
        return User::where(fn ($q) => $q->where('email', 'like', '%@'.$domain)->orWhere('email', 'like', '%.'.$domain))->count();
    }
}
