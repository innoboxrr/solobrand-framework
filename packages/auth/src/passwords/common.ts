/**
 * The most common passwords from public breach corpora (SecLists top lists),
 * lower-cased. A password whose normalized form is here is refused at
 * registration and on change. Kept small on purpose: the min length (12) already
 * rules out most of the top-1000, so this list is weighted to ≥ 8 characters.
 */
const LIST = `
123456 password 12345678 qwerty 123456789 12345 1234 111111 1234567 dragon 123123 baseball abc123 football monkey
letmein 696969 shadow master 666666 qwertyuiop 123321 mustang 1234567890 michael 654321 superman 1qaz2wsx 7777777
121212 000000 qazwsx 123qwe killer trustno1 jordan jennifer zxcvbnm asdfgh hunter buster soccer harley batman andrew
tigger sunshine iloveyou 2000 charlie robert thomas hockey ranger daniel starwars klaster 112233 george computer
michelle jessica pepper 1111 zxcvbn 555555 11111111 131313 freedom 777777 pass maggie 159753 aaaaaa ginger princess
joshua cheese amanda summer love ashley nicole chelsea biteme matthew access yankees 987654321 dallas austin thunder
taylor matrix minecraft william corvette hello martin heather secret merlin diamond 1234qwer gfhjkm hammer silver 222222
88888888 anthony justin test bailey q1w2e3r4t5 patrick internet scooter orange 11111 golfer cookie richard samantha
bigdog guitar jackson whatever mickey chicken sparky snoopy maverick phoenix camaro peanut morgan welcome falcon
cowboy ferrari samsung andrea smokey steelers joseph mercedes dakota arsenal eagles melissa boomer booboo spider
nascar monster tigers yellow xxxxxx 123123123 gateway marina diablo bulldog qwer1234 compaq purple hardcore banana
junior hannah 123654 porsche lakers iceman money cowboys 987654 london tennis 999999 ncc1701 coffee scooby 0000
miller boston q1w2e3r4 brandon yamaha chester mother forever johnny edward 333333 oliver redsox player nikita knight
fender barney midnight please brandy chicago badboy slayer rangers charles angel flower bigdaddy rabbit wizard
bigdick jasper enter rachel chris steven winner adidas victoria natasha 1q2w3e4r jasmine winter prince panties marine
ghbdtn fishing cocacola casper james 232323 raiders 888888 marlboro gandalf asdfasdf crystal 87654321 12344321 golden
8675309 private 1q2w3e4r5t passw0rd p@ssw0rd p@ssword password1 password12 password123 password1234 password12345
passwordpassword qwerty123 qwerty1234 qwertyuiop123 qwerty12345 iloveyou1 iloveyou123 welcome1 welcome123 admin
admin123 administrator letmein123 abc12345 abcd1234 abcdef abcdefg abcdefgh 1qaz2wsx3edc zaq12wsx zaq1zaq1 asdf1234
asdfghjkl asdfghjkl123 zxcvbnm123 qazwsxedc 1q2w3e 1q2w3e4r5t6y 123456a 123456789a a123456 a123456789 aa123456
123abc 123qweasd 123qweasdzxc qweasdzxc qweasd 1qazxsw2 changeme changeme123 default guest root toor test123
testing test1234 secret123 trustno11 football1 baseball1 monkey123 dragon123 sunshine1 princess1 superman1
batman123 master123 shadow123 michael1 jordan23 charlie1 starwars1 pokemon pokemon123 naruto liverpool chelsea1
manchester barcelona realmadrid juventus abcabc 112233445566 123456123456 1234512345 12341234 11223344 00000000
0000000000 1111111111 1234567891 12345678910 123456789012 0987654321 147258369 147852369 159357 741852963 963852741
qwertyui qwertyu zxcvbnma 1234abcd zaqxswcde mypassword mypassword1 yourpassword nopassword password!
password!1 passw0rd1 p4ssw0rd p455w0rd pa55word pa55w0rd letmein1 sunshine123 iloveu loveyou lovely loveme
trustme trustnoone whatever1 hello123 hello1234 helloworld welcome2024 welcome2025 welcome2026 summer2024
summer2025 summer2026 winter2024 winter2025 winter2026 spring2025 autumn2025 password2024 password2025 password2026
qwerty2025 qwerty2026 contraseña contrasena contrasena123 contraseña123 micontrasena 123456789qwerty
teamo tequiero teamo123 mexico mexico123 argentina colombia espana españa amor amorcito princesa princesa123
corazon estrella mariposa angelito chocolate america barcelona1 cristiano messi messi10 cr7cr7 futbol futbol123
jesucristo diosesamor dios123 bendicion familia familia123 mimamá mama123 papa123 hola123 hola1234 holamundo
1234567890qwerty qwertyuiopasdfghjkl iloveyou2 starwars123 trustno1234 superman123 minecraft123 roblox roblox123
fortnite fortnite123 dragonball goku goku123 anime anime123 computer1 internet1 samsung123 iphone iphone123 google
google123 facebook facebook123 instagram linkedin youtube netflix spotify microsoft apple123 android
`;

export const COMMON_PASSWORDS: ReadonlySet<string> = new Set(LIST.split(/\s+/).filter(Boolean));

/** True when the password, lower-cased and trimmed, is a known common password. */
export function isCommonPassword(plain: string): boolean {
  const n = plain.normalize('NFKC').trim().toLowerCase();
  if (COMMON_PASSWORDS.has(n)) return true;
  // One character repeated ("aaaaaaaaaaaa") or a run of one common word ("passwordpassword…").
  if (/^(.)\1*$/u.test(n)) return true;
  for (let size = 1; size <= n.length / 2; size++) {
    if (n.length % size !== 0) continue;
    const unit = n.slice(0, size);
    if (unit.repeat(n.length / size) === n && (COMMON_PASSWORDS.has(unit) || size <= 4)) return true;
  }
  return false;
}
