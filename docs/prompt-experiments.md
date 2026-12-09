# Prompt preset experiments

On 9 December 2026, each question was sent through Enyx's `/api/chat` to the local `llama3.2:3b` model with each of the three shipped system prompts. Every request began with empty history and used temperature 0 and a 160-token reply cap. Each preset and question was run once. The blocks below contain the returned text.

## Question 1

> Why does the daytime sky usually look blue? Explain it to a 12-year-old.

### Helpful assistant · 160 output tokens

```text
So, you know how we can see different colors, like red, green, and blue? Well, when sunlight enters Earth's atmosphere, it scatters, or bounces around, in all directions. This scattering happens because of the tiny molecules of gases in the air, like nitrogen and oxygen.

Now, here's the cool part: shorter (blue) wavelengths of light scatter more than longer (red) wavelengths. Think of it like a big game of dodgeball. The blue light is like a small, fast ball that's easy to dodge, while the red light is like a big, slow ball that's harder to dodge.

When we look up at the sky, we see mostly the blue light that's been scattered in all directions. That's why the daytime sky usually looks blue!
```

### Concise expert · 70 output tokens

```text
The daytime sky usually looks blue because of a thing called Rayleigh scattering, which is when sunlight scatters off tiny molecules of gases in the Earth's atmosphere. The shorter, blue wavelengths of light are scattered more than the longer, red wavelengths, making the sky appear blue. This happens when sunlight enters the Earth's atmosphere at a shallow angle.
```

### Socratic tutor · 68 output tokens

```text
That's a great question to explore! When we look at the daytime sky, it often appears blue. Can you think of what might be happening to the light from the sun as it travels through the Earth's atmosphere? What kind of things in the air might be scattering or bending the light in a way that makes it look blue?
```

The Helpful assistant used a conversational analogy and gave the core explanation, although the unequal ball speeds are misleading and the reply reached the token cap. The Concise expert met its three-sentence limit and named Rayleigh scattering, then incorrectly implied that a shallow angle is required. The Socratic tutor asked two guiding questions and withheld the explanation as instructed. Its reference to bending was less precise than focusing on scattering. [NASA Space Place](https://spaceplace.nasa.gov/blue-sky/en/)

## Question 2

> How many times does the letter r appear in the word strawberry? Show how you counted.

### Helpful assistant · 126 output tokens

```text
To count the number of times the letter "r" appears in the word "strawberry", I will break it down:

1. I will write out the word: s-t-r-a-w-b-e-r-r-y
2. I will look for the letter "r" in the word: I see it in the 5th and 7th positions.
3. I will count the number of times the letter "r" appears: There are 2 "r"s in the word "strawberry".

So, the letter "r" appears 2 times in the word "strawberry".
```

### Concise expert · 55 output tokens

```text
The letter "r" appears three times in the word "strawberry". I counted by looking at each letter individually: s-t-r-a-w-b-e-r-r-y, and then I identified the "r"s as the third, fifth, and seventh letters.
```

### Socratic tutor · 50 output tokens

```text
Let's count the Rs together. How would you start counting the Rs in the word "strawberry"? Would you start with the first letter, or would you look for a pattern or a specific part of the word that contains the Rs?
```

The correct count is three, at positions 3, 8, and 9. The Helpful assistant spelled the word correctly but gave the wrong count and positions. The Concise expert gave the correct count with incorrect positions. Both errors are consistent with a model generating plausible prose about a count without checking each character. The Socratic tutor followed its teaching brief and withheld the count, although a question about marking each occurrence would have been a more concrete hint. A deterministic character-counting function would provide a reliable answer to this task.
