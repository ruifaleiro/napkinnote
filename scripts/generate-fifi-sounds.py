"""
Gerador sintético de 3 variações originais (100% livres de direitos autorais)
do som de notificação "Fifi" inspirado no assobio doce e curto das capivaras.
Formato: WAV PCM 16-bit, 44.1 kHz, mono, pronto para avaliação e uso em Android/iOS.
"""
import math
import os
import random
import struct
import wave

SAMPLE_RATE = 44100


def write_wav(path: str, samples: list[float]) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    peak = max((abs(s) for s in samples), default=1.0)
    scale = 0.78 / peak if peak > 0 else 1.0
    with wave.open(path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SAMPLE_RATE)
        frames = bytearray()
        for s in samples:
            val = max(-1.0, min(1.0, s * scale))
            frames.extend(struct.pack("<h", int(val * 32767)))
        wf.writeframes(bytes(frames))


def capy_chirp(
    duration_s: float,
    f_start: float,
    f_peak: float,
    f_end: float,
    breath_amount: float = 0.035,
    vibrato_hz: float = 28.0,
    vibrato_depth: float = 0.009,
    warmth: float = 0.22,
    seed: int = 7,
) -> list[float]:
    """
    Sintetiza uma sílaba orgânica estilo assobio de capivara ("fii" / "fí"):
    - Curva de pitch em arco suave (sobe rápido e arredonda no final)
    - Fundamental pura + 2º e 3º harmônicos suaves (timbre de assobio vocal doce)
    - Leve sopro filtrado (ruído suavizado) para soar natural e não eletrônico
    - Envelope sem cliques (attack suave + decay natural)
    """
    rng = random.Random(seed)
    n = int(SAMPLE_RATE * duration_s)
    out = [0.0] * n
    phase1 = 0.0
    phase2 = 0.0
    phase3 = 0.0
    lp_noise = 0.0

    for i in range(n):
        t = i / SAMPLE_RATE
        u = i / max(1, n - 1)  # 0..1

        # Curva de pitch em arco orgânico (tipo "fii" subindo levemente)
        if u < 0.45:
            p = u / 0.45
            freq = f_start + (f_peak - f_start) * math.sin(p * math.pi * 0.5)
        else:
            p = (u - 0.45) / 0.55
            freq = f_peak + (f_end - f_peak) * (1.0 - math.cos(p * math.pi * 0.5))

        # Micro-vibrato natural
        freq *= 1.0 + vibrato_depth * math.sin(2.0 * math.pi * vibrato_hz * t)

        phase1 += 2.0 * math.pi * freq / SAMPLE_RATE
        phase2 += 2.0 * math.pi * (freq * 2.0) / SAMPLE_RATE
        phase3 += 2.0 * math.pi * (freq * 3.0) / SAMPLE_RATE

        # Envelope orgânico (ataque ~14% da sílaba, cauda suave)
        attack = min(1.0, u / 0.14) ** 1.4
        release = ((1.0 - u) / 0.86) ** 1.35 if u > 0.14 else 1.0
        env = attack * release

        # Sopro orgânico com filtro passa-baixa simples (suaviza o "f" inicial)
        raw_n = rng.uniform(-1.0, 1.0)
        lp_noise = 0.82 * lp_noise + 0.18 * raw_n
        breath_env = math.exp(-u * 5.5) * breath_amount

        tone = (
            1.0 * math.sin(phase1)
            + warmth * math.sin(phase2 + 0.3)
            + (warmth * 0.25) * math.sin(phase3)
        )
        out[i] = env * tone + breath_env * lp_noise

    return out


def paper_rustle(duration_s: float = 0.065, amplitude: float = 0.12) -> list[float]:
    """Micro-som gentil de papel/guardanapo dobrando antes do 'fifi'."""
    rng = random.Random(42)
    n = int(SAMPLE_RATE * duration_s)
    out = [0.0] * n
    prev = 0.0
    prev2 = 0.0
    for i in range(n):
        u = i / max(1, n - 1)
        white = rng.uniform(-1.0, 1.0)
        # Band-pass leve para soar como toque macio de papel
        bp = 0.65 * (white - prev) + 0.25 * prev2
        prev2 = bp
        prev = white
        env = math.sin(u * math.pi) ** 1.5
        out[i] = bp * env * amplitude
    return out


def concat_with_gap(parts: list[tuple[list[float], float]]) -> list[float]:
    """Concatena segmentos (samples, pausa_em_segundos_depois) com tail curto limpo."""
    buf: list[float] = []
    for seg, gap_s in parts:
        buf.extend(seg)
        buf.extend([0.0] * int(SAMPLE_RATE * gap_s))
    return buf


def main() -> None:
    out_dir = r"c:\Users\ruifa\Documents\.Projetos de Deus\.Nexdataai\0 - EBSA\Solicitações\GMUDs\Revisar\napkin-note\assets\audio"

    # Variação 1: "Fii-fí!" Suave e Doce (assobio clássico acolhedor de capivara)
    s1_a = capy_chirp(0.115, f_start=1580, f_peak=2080, f_end=1920, breath_amount=0.04, warmth=0.18, seed=11)
    s1_b = capy_chirp(0.145, f_start=1820, f_peak=2460, f_end=2280, breath_amount=0.035, warmth=0.20, seed=12)
    v1 = concat_with_gap([(s1_a, 0.055), (s1_b, 0.04)])
    write_wav(os.path.join(out_dir, "capy_fifi_v1_suave.wav"), v1)

    # Variação 2: "Fi-fí!" Alegre e Saltitante (um pouco mais rápido e expressivo)
    s2_a = capy_chirp(0.085, f_start=1760, f_peak=2240, f_end=2100, breath_amount=0.03, warmth=0.16, seed=21)
    s2_b = capy_chirp(0.125, f_start=2150, f_peak=2820, f_end=2640, breath_amount=0.025, warmth=0.18, seed=22)
    v2 = concat_with_gap([(s2_a, 0.040), (s2_b, 0.04)])
    write_wav(os.path.join(out_dir, "capy_fifi_v2_alegre.wav"), v2)

    # Variação 3: "Papel + Fii-fí!" (micro-toque de guardanapo + assobio doce)
    rustle = paper_rustle(0.06, amplitude=0.14)
    s3_a = capy_chirp(0.105, f_start=1640, f_peak=2140, f_end=1980, breath_amount=0.04, warmth=0.19, seed=31)
    s3_b = capy_chirp(0.135, f_start=1940, f_peak=2560, f_end=2380, breath_amount=0.03, warmth=0.20, seed=32)
    v3 = concat_with_gap([(rustle, 0.015), (s3_a, 0.050), (s3_b, 0.04)])
    write_wav(os.path.join(out_dir, "capy_fifi_v3_papel.wav"), v3)

    print("GENERATED_OK:", sorted(os.listdir(out_dir)))


if __name__ == "__main__":
    main()
