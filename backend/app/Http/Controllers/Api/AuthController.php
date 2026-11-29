<?php

namespace App\Http\Controllers\Api;

use App\Actions\Auth\GoogleLoginAction;
use App\Actions\Auth\LoginUserAction;
use App\Actions\Auth\RegisterUserAction;
use App\Http\Controllers\Controller;
use App\Http\Requests\Auth\GoogleLoginRequest;
use App\Http\Requests\Auth\LoginRequest;
use App\Http\Requests\Auth\RegisterRequest;
use App\Http\Resources\UserResource;
use App\Models\User;
use App\Services\Auth\EmailDomainChecker;
use App\Services\Auth\GoogleTokenVerifier;
use App\Traits\ApiResponseTrait;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class AuthController extends Controller
{
    use ApiResponseTrait;

    public function __construct(
        protected RegisterUserAction $registerAction,
        protected LoginUserAction $loginAction,
    ) {}

    /**
     * Checks an email on the sign-up page as soon as it is typed (before the whole form is sent):
     * temp mail, a domain that can't receive email, or an address that already has an account.
     */
    public function checkEmail(Request $request, EmailDomainChecker $checker): JsonResponse
    {
        $email = mb_strtolower(trim((string) $request->validate(['email' => ['required', 'string', 'max:255']])['email']));
        if (filter_var($email, FILTER_VALIDATE_EMAIL) === false) {
            return $this->successResponse(['status' => 'invalid', 'message' => 'Please enter a valid email address.'], 'Email checked');
        }
        $result = config('auth.disposable_emails.block_signup', true) ? $checker->check($email) : EmailDomainChecker::OK;
        if ($result !== EmailDomainChecker::OK) {
            return $this->successResponse(['status' => $result, 'message' => $checker->message($result)], 'Email checked');
        }
        if (User::where('email', $email)->exists()) {
            return $this->successResponse(['status' => 'taken', 'message' => 'This email already has an account. Sign in instead.'], 'Email checked');
        }

        return $this->successResponse(['status' => 'ok', 'message' => null], 'Email checked');
    }

    /**
     * Register a new user account.
     */
    public function register(RegisterRequest $request): JsonResponse
    {
        $result = $this->registerAction->execute($request->validated());

        return $this->successResponse([
            'user' => new UserResource($result['user']),
            'token' => $result['token'],
        ], 'Registration successful', 201);
    }

    /**
     * Authenticate and issue an API token.
     */
    public function login(LoginRequest $request): JsonResponse
    {
        $result = $this->loginAction->execute($request->validated());

        return $this->successResponse([
            'user' => new UserResource($result['user']),
            'token' => $result['token'],
        ], 'Login successful');
    }

    /**
     * "Continue with Google": exchange a Google access token for an API token.
     */
    public function google(GoogleLoginRequest $request, GoogleLoginAction $action, GoogleTokenVerifier $verifier): JsonResponse
    {
        if (! $verifier->isConfigured()) {
            return $this->errorResponse('Google sign-in is not set up on this server yet. Please use email and password.', 503, ['code' => ['google_not_configured']]);
        }
        $result = $action->execute($request->validated('access_token'), $request->validated('attribution'));

        return $this->successResponse([
            'user' => new UserResource($result['user']),
            'token' => $result['token'],
        ], $result['created'] ? 'Account created with Google' : 'Login successful', $result['created'] ? 201 : 200);
    }

    /**
     * Revoke the current user token.
     */
    public function logout(Request $request): JsonResponse
    {
        $request->user()->currentAccessToken()?->delete();

        return $this->successResponse(null, 'Logged out successfully');
    }

    /**
     * Return authenticated user profile.
     */
    public function me(Request $request): JsonResponse
    {
        return $this->successResponse([
            'user' => new UserResource($request->user()),
        ], 'User profile retrieved');
    }
}
