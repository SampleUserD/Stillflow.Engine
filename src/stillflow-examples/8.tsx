import { runtime } from '@stillflow/engine'

const { $ } = runtime

function Card(title: string, subheader: any) {
  return (
    <div class="card">
      <h1>{title}</h1>
      <div class="card-subheader">
        {subheader}
      </div>
    </div>
  )
}

const App = $(<Card title="Hello, viewers!" subheader={<h2>Hello!</h2>} />)(document.body)