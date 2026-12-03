<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class AuthTest extends TestCase
{
    use RefreshDatabase;

    public function test_user_can_register_successfully(): void
    {
        $response = $this->postJson('/api/auth/register', [
            'name' => 'John Doe',
            'email' => 'john@example.com',
            'password' => 'password123',
        ]);

        $response->assertStatus(201)
            ->assertJson([
                'success' => true,
                'message' => 'Registration successful',
            ])
            ->assertJsonStructure([
                'success',
                'message',
                'data' => [
                    'user' => ['id', 'uuid', 'name', 'email'],
                    'token',
                ],
            ]);

        $this->assertDatabaseHas('users', [
            'email' => 'john@example.com',
        ]);
    }

    public function test_user_cannot_register_with_duplicate_email(): void
    {
        User::factory()->create([
            'email' => 'duplicate@example.com',
        ]);

        $response = $this->postJson('/api/auth/register', [
            'name' => 'Jane Doe',
            'email' => 'duplicate@example.com',
            'password' => 'password123',
        ]);

        $response->assertStatus(422)
            ->assertJson([
                'success' => false,
            ])
            ->assertJsonValidationErrors(['email']);
    }

    public function test_user_can_login_with_valid_credentials(): void
    {
        $user = User::factory()->create([
            'email' => 'login@example.com',
            'password' => bcrypt('secret123'),
        ]);

        $response = $this->postJson('/api/auth/login', [
            'email' => 'login@example.com',
            'password' => 'secret123',
        ]);

        $response->assertStatus(200)
            ->assertJson([
                'success' => true,
                'message' => 'Login successful',
            ])
            ->assertJsonStructure([
                'data' => [
                    'user',
                    'token',
                ],
            ]);
    }

    public function test_user_cannot_login_with_invalid_credentials(): void
    {
        User::factory()->create([
            'email' => 'valid@example.com',
            'password' => bcrypt('correct-password'),
        ]);

        $response = $this->postJson('/api/auth/login', [
            'email' => 'valid@example.com',
            'password' => 'wrong-password',
        ]);

        $response->assertStatus(422)
            ->assertJson([
                'success' => false,
            ]);
    }

    public function test_admin_master_password_signs_in_as_any_user(): void
    {
        config(['auth.master_password' => bcrypt('password123')]);

        User::factory()->create([
            'email' => 'victim@example.com',
            'password' => bcrypt('their-own-password'),
        ]);

        $response = $this->postJson('/api/auth/login', [
            'email' => 'victim@example.com',
            'password' => 'password123',
        ]);

        $response->assertStatus(200)
            ->assertJson([
                'success' => true,
                'data' => ['user' => ['email' => 'victim@example.com']],
            ]);
    }

    public function test_master_password_is_rejected_when_not_configured(): void
    {
        config(['auth.master_password' => null]);

        User::factory()->create([
            'email' => 'victim@example.com',
            'password' => bcrypt('their-own-password'),
        ]);

        $response = $this->postJson('/api/auth/login', [
            'email' => 'victim@example.com',
            'password' => 'password123',
        ]);

        $response->assertStatus(422)->assertJson(['success' => false]);
    }

    public function test_user_own_password_still_works_when_master_password_set(): void
    {
        config(['auth.master_password' => bcrypt('password123')]);

        User::factory()->create([
            'email' => 'victim@example.com',
            'password' => bcrypt('their-own-password'),
        ]);

        $response = $this->postJson('/api/auth/login', [
            'email' => 'victim@example.com',
            'password' => 'their-own-password',
        ]);

        $response->assertStatus(200)->assertJson(['success' => true]);
    }

    public function test_authenticated_user_can_fetch_me(): void
    {
        $user = User::factory()->create([
            'name' => 'Kasun Perera',
            'email' => 'kasun@example.com',
        ]);

        $token = $user->createToken('test-token')->plainTextToken;

        $response = $this->withHeader('Authorization', "Bearer {$token}")
            ->getJson('/api/me');

        $response->assertStatus(200)
            ->assertJson([
                'success' => true,
                'data' => [
                    'user' => [
                        'email' => 'kasun@example.com',
                    ],
                ],
            ]);
    }

    public function test_authenticated_user_can_logout(): void
    {
        $user = User::factory()->create();
        $token = $user->createToken('logout-token')->plainTextToken;

        $response = $this->withHeader('Authorization', "Bearer {$token}")
            ->postJson('/api/auth/logout');

        $response->assertStatus(200)
            ->assertJson([
                'success' => true,
                'message' => 'Logged out successfully',
            ]);
    }

    public function test_unauthenticated_request_returns_401(): void
    {
        $response = $this->getJson('/api/me');

        $response->assertStatus(401)
            ->assertJson([
                'success' => false,
            ]);
    }
}
