import { runtime } from '@stillflow/engine'

const { $ } = runtime

function Card(title: string, subheader: any) {
  function SubCard(title: string) {
    function Header(title: string) {
      return <h3>{helper(title)}</h3>
    }

    return <div><Header title={title} /></div>
  }

  function helper(text: string) {
    return `Hello, ${text}`
  }

  function fib(n: number) {
    if (n == 0 || n == 1) {
      return n
    }

    return fib(n - 1) + fib(n - 2)
  }

  return (
    <div class="card">
      <h1><SubCard title="Viewers!" /></h1>
      <h2>{fib(title.length)}</h2>
      <div class="card-subheader">
        {subheader}
      </div>
    </div>
  )
}

const App = $(<Card title="Hello, viewers!" subheader={<h2>Hello!</h2>} />)(document.body)