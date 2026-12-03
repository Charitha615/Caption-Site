<?php

namespace Database\Factories;

use App\Models\LiveNotice;
use Illuminate\Database\Eloquent\Factories\Factory;

/** @extends Factory<LiveNotice> */
class LiveNoticeFactory extends Factory
{
    protected $model = LiveNotice::class;

    public function definition(): array
    {
        return [
            'message' => $this->faker->sentence(),
            'level' => 'info',
            'dismissible' => true,
            'active' => true,
            'starts_at' => null,
            'expires_at' => null,
            'created_by' => null,
        ];
    }

    public function warning(): static
    {
        return $this->state(['level' => 'warning']);
    }

    public function critical(): static
    {
        return $this->state(['level' => 'critical', 'dismissible' => false]);
    }

    public function inactive(): static
    {
        return $this->state(['active' => false]);
    }

    public function expired(): static
    {
        return $this->state(['expires_at' => now()->subHour()]);
    }
}
