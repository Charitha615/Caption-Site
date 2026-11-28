<?php

namespace Database\Factories;

use App\Models\IssueReport;
use App\Models\User;
use Illuminate\Database\Eloquent\Factories\Factory;
use Illuminate\Support\Str;

/**
 * @extends Factory<IssueReport>
 */
class IssueReportFactory extends Factory
{
    public function definition(): array
    {
        return [
            'uuid' => (string) Str::uuid(),
            'user_id' => User::factory(),
            'source' => 'caption-studio',
            'description' => fake()->sentence(12),
            'page_url' => '/projects/'.Str::uuid().'/editor',
            'context' => ['browser' => 'Chrome', 'screen' => '1920x1080'],
            'status' => IssueReport::STATUS_OPEN,
        ];
    }

    public function resolved(): static
    {
        return $this->state(fn () => ['status' => IssueReport::STATUS_RESOLVED, 'resolved_at' => now(), 'admin_reply' => 'Fixed, thank you!']);
    }
}
