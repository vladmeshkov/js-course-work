/*
 * Алгоритм Луна (ISO/IEC 7812) для номеров банковских карт - каждая вторая цифра справа удваивается,
 * сумма всех цифр с контрольной должна делиться на 10. Ловит опечатку в одной цифре.
 */

/** @param {string} digits номер карты без последней контрольной цифры */
export function luhnCheckDigit(digits) {
  let sum = 0;
  const reversed = [...digits].reverse();
  reversed.forEach((ch, i) => {
    let n = Number(ch);
    if (i % 2 === 0) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  });
  return (10 - (sum % 10)) % 10;
}
